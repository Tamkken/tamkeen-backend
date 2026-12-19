const crypto = require("node:crypto");
const mongoose = require("mongoose");

const Payment = require("../models/payment");
const PaymentWebhookEvent = require("../models/payment_webhook_event");
const Subscription = require("../models/subscription");
const Course = require("../models/course");
const Class = require("../models/class");
const User = require("../models/user");
const AppError = require("../utils/AppError");
const { get_kashier_config } = require("../config/kashier");
const { verify_kashier_webhook_signature } = require("../utils/kashier_signature");
const {
    is_kashier_success_response_code
} = require("../utils/kashier_response_codes");
const {
    encode_kashier_merchant_redirect
} = require("../utils/kashier_payment_session");
const {
    evaluate_kashier_order_reconciliation,
    amount_matches,
    to_minor_units,
    get_order_refunded_minor
} = require("../utils/kashier_order_reconciliation");
const {
    normalize_event,
    get_required_signed_fields,
    classify_webhook,
    compute_refund_state,
    reversal_amount_is_valid
} = require("../utils/kashier_webhook_policy");

const PAYMENT_SESSION_MINUTES = 30;
const PROVIDER_REQUEST_TIMEOUT = 10000;

// Payment + subscription + audit row change together, so the transaction must
// be durable and consistent: a snapshot read, and a write that a majority of
// the replica set has acknowledged (a primary failover right after commit can
// never roll a confirmed payment back). maxCommitTimeMS stops a stuck commit
// from holding a webhook open until Kashier gives up on it.
const TRANSACTION_OPTIONS = {
    readConcern: { level: "snapshot" },
    writeConcern: { w: "majority" },
    readPreference: "primary",
    maxCommitTimeMS: 10000
};

// A pending payment that never received a Kashier session (crash/timeout
// between the two writes) is considered abandoned after this long.
const SESSION_CREATION_GRACE_MS = 45 * 1000;
// A second request that arrives while the first one is still creating the
// session waits briefly for it instead of failing with a conflict.
const SESSION_WAIT_MS = 4000;
const SESSION_WAIT_STEP_MS = 400;

// A student-triggered check that arrives this soon after the previous one is
// answered from our own database instead of calling Kashier again.
const RECONCILE_COOLDOWN_MS = 5 * 1000;

const SESSION_SUCCESS_STATUSES = ["SUCCESS", "PAID", "CAPTURED", "APPROVED"];
const SESSION_OPEN_STATUSES = ["PENDING", "CREATED", "OPENED", "PROCESSING"];
const SESSION_FAILED_STATUSES = ["FAILURE", "FAILED"];
const SESSION_DEAD_STATUSES = ["EXPIRED", "CANCELLED", "CANCELED"];

// Reasons that mean "a human must look at this order".
const REVIEW_REASONS_FROM_RECONCILIATION = new Set([
    "refund_requires_manual_review"
]);

function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

function format_payment(payment, include_checkout_url = false) {
    const result = {
        _id: payment._id,
        course: payment.course,
        provider: payment.provider,
        amount: payment.amount,
        currency: payment.currency,
        status: payment.status,
        merchant_order_id: payment.merchant_order_id,
        provider_transaction_id: payment.provider_transaction_id || null,
        payment_method: payment.payment_method || null,
        refunded_amount: payment.refunded_amount || 0,
        refunded_at: payment.refunded_at || null,
        expires_at: payment.expires_at,
        paid_at: payment.paid_at || null,
        failed_at: payment.failed_at || null,
        createdAt: payment.createdAt,
        updatedAt: payment.updatedAt
    };

    if (include_checkout_url && payment.checkout_url) {
        result.checkout_url = payment.checkout_url;
    }

    return result;
}

async function ensure_course_can_be_purchased(course_id) {
    const course = await Course.findOne({ _id: course_id, is_active: true })
        .select("_id title teacher class subject_id price is_active");

    if (!course) {
        throw AppError("Course is not available for new purchases", 404);
    }

    if (!Number.isSafeInteger(course.price) || course.price <= 0) {
        throw AppError("Course price is not valid for payment", 409);
    }

    const teacher = await User.findOne({
        _id: course.teacher,
        role: "teacher",
        account_status: "active",
        approval_status: "approved"
    }).select("_id");

    if (!teacher) {
        throw AppError("Course is not available for new purchases", 404);
    }

    const class_data = await Class.findOne({
        _id: course.class,
        is_active: true,
        subjects: {
            $elemMatch: {
                _id: course.subject_id,
                is_active: true
            }
        }
    }).select("_id");

    if (!class_data) {
        throw AppError("Course is not available for new purchases", 404);
    }

    return course;
}

// ---------------------------------------------------------------------------
// Kashier HTTP client
// ---------------------------------------------------------------------------

// Errors that mean "Kashier cannot serve us right now" (network, 5xx, 429,
// rejected credentials). The sweeper counts these to stop hammering a provider
// that is down instead of waiting on a timeout for every single row.
function provider_unavailable_error(message, status_code) {
    const error = AppError(message, status_code);
    error.provider_unavailable = true;
    return error;
}

function get_retry_delay_ms(response, attempt) {
    const retry_after = Number(
        response && response.headers && typeof response.headers.get === "function"
            ? response.headers.get("retry-after")
            : NaN
    );

    // Honour Retry-After, but never let a provider park a student's request
    // for long. Otherwise exponential backoff with a little jitter so many
    // workers do not retry in lockstep.
    if (Number.isFinite(retry_after) && retry_after >= 0) {
        return Math.min(retry_after * 1000, 2000);
    }

    return 300 * (attempt + 1) + Math.floor(Math.random() * 150);
}

// `retries` is only for idempotent GET requests. Session creation (POST) is
// never retried automatically so a timeout cannot create duplicate sessions.
async function kashier_request(
    url,
    options,
    error_message,
    { retries = 0 } = {}
) {
    let last_error = null;

    for (let attempt = 0; attempt <= retries; attempt += 1) {
        let response;
        let body = null;

        try {
            response = await fetch(url, {
                ...options,
                // The API never redirects. Following one could forward the
                // Secret Key to another host.
                redirect: "error",
                signal: AbortSignal.timeout(PROVIDER_REQUEST_TIMEOUT)
            });

            const response_text = await response.text();

            if (response_text) {
                try {
                    body = JSON.parse(response_text);
                } catch (error) {
                    body = null;
                }
            }
        } catch (error) {
            console.error("[KASHIER NETWORK/TIMEOUT ERROR]", {
                name: error.name,
                message: error.message,
                attempt: attempt + 1
            });

            last_error = provider_unavailable_error(
                "Could not connect to Kashier. Check the network and try again",
                503
            );

            if (attempt < retries) {
                await sleep(get_retry_delay_ms(null, attempt));
                continue;
            }

            throw last_error;
        }

        if (!response.ok) {
            const provider_message = body && (
                body.message ||
                body.error ||
                body.description
            );

            console.error("[KASHIER API ERROR]", {
                status: response.status,
                attempt: attempt + 1,
                message: typeof provider_message === "string"
                    ? provider_message.slice(0, 250)
                    : "Kashier returned an unreadable error"
            });

            // 401/403 will not fix themselves on a retry. The usual causes are
            // a wrong or rolled Secret Key, a key without the needed
            // permission, or a server whose egress IP is not on the key's
            // allow-list (the classic go-live-day outage). Say so loudly.
            if (response.status === 401 || response.status === 403) {
                console.error("[KASHIER AUTH ERROR]", {
                    status: response.status,
                    hint: "Check KASHIER_SECRET_KEY, the key's permissions and the server IP allow-list in the Kashier dashboard"
                });

                throw provider_unavailable_error(error_message, 502);
            }

            const retryable = response.status >= 500 || response.status === 429;

            last_error = retryable
                ? provider_unavailable_error(
                    error_message,
                    response.status === 429 ? 503 : 502
                )
                : AppError(error_message, 502);

            if (attempt < retries && retryable) {
                await sleep(get_retry_delay_ms(response, attempt));
                continue;
            }

            throw last_error;
        }

        if (!body || typeof body !== "object") {
            console.error("[KASHIER INVALID RESPONSE]", {
                status: response.status
            });

            throw AppError("Kashier returned an invalid response", 502);
        }

        return body;
    }

    throw last_error || AppError(error_message, 502);
}

async function create_kashier_session(payment, student) {
    const config = get_kashier_config();
    const expires_at = new Date(Date.now() + PAYMENT_SESSION_MINUTES * 60 * 1000);

    const request_body = {
        expireAt: expires_at.toISOString(),
        maxFailureAttempts: 1,
        amount: payment.amount.toFixed(2),
        currency: payment.currency,
        order: payment.merchant_order_id,
        merchantId: config.merchant_id,
        merchantRedirect: encode_kashier_merchant_redirect(
            config.merchant_redirect_url
        ),
        serverWebhook: config.webhook_url,
        display: "ar",
        type: "one-time",
        allowedMethods: "card,wallet",
        failureRedirect: true,
        manualCapture: false,
        description: `EduAI course ${payment.merchant_order_id}`,
        customer: {
            email: student.email,
            reference: student._id.toString()
        },
        saveCard: "optional",
        retrieveSavedCard: false,
        interactionSource: "ECOMMERCE"
    };

    const body = await kashier_request(
        `${config.api_url}/v3/payment/sessions`,
        {
            method: "POST",
            headers: {
                Authorization: config.secret_key,
                "api-key": config.payment_api_key,
                "Content-Type": "application/json"
            },
            body: JSON.stringify(request_body)
        },
        "Could not start the payment process. Please try again"
    );

    if (typeof body.sessionUrl !== "string" || typeof body._id !== "string") {
        throw AppError("Payment provider returned an invalid payment session", 502);
    }

    let checkout_url;

    try {
        checkout_url = new URL(body.sessionUrl);
    } catch (error) {
        throw AppError("Payment provider returned an invalid checkout URL", 502);
    }

    if (checkout_url.protocol !== "https:" || checkout_url.hostname !== "payments.kashier.io") {
        throw AppError("Payment provider returned an untrusted checkout URL", 502);
    }

    return {
        provider_session_id: body._id,
        checkout_url: checkout_url.toString(),
        expires_at
    };
}

async function get_kashier_session(payment) {
    const config = get_kashier_config();

    if (!payment.provider_session_id) {
        return null;
    }

    const body = await kashier_request(
        `${config.api_url}/v3/payment/sessions/${encodeURIComponent(payment.provider_session_id)}/payment`,
        {
            method: "GET",
            headers: { Authorization: config.secret_key }
        },
        "Could not verify the previous payment session",
        { retries: 1 }
    );

    const session = body.data;

    if (
        !session ||
        session.sessionId !== payment.provider_session_id ||
        String(session.merchantOrderId) !== payment.merchant_order_id ||
        session.currency !== payment.currency ||
        !amount_matches(session.amount, payment.amount) ||
        (session.merchantId && session.merchantId !== config.merchant_id)
    ) {
        throw AppError("Previous payment session does not match this payment", 409);
    }

    return session;
}

async function get_kashier_order_by_merchant_order_id(payment) {
    const config = get_kashier_config();
    const query = new URLSearchParams({
        search: payment.merchant_order_id,
        page: "1",
        limit: "20"
    });

    const body = await kashier_request(
        `${config.api_url}/v3/payment/orders?${query.toString()}`,
        {
            method: "GET",
            headers: {
                Authorization: config.secret_key
            }
        },
        "Could not reconcile this payment with Kashier",
        { retries: 1 }
    );

    if (
        body.status !== "SUCCESS" ||
        !Array.isArray(body.data)
    ) {
        throw AppError(
            "Kashier returned an invalid order reconciliation response",
            502
        );
    }

    // Kashier's search parameter is a partial match. Always select the exact
    // merchantOrderId locally before trusting any returned order.
    return body.data.find((order) =>
        String(order.merchantOrderId || "") === payment.merchant_order_id
    ) || null;
}

// ---------------------------------------------------------------------------
// Small database helpers (all conditional, so they never override a payment
// that a webhook has already moved to a final state)
// ---------------------------------------------------------------------------

async function close_pending_payment(payment_id, status, reason) {
    const result = await Payment.updateOne(
        { _id: payment_id, status: "pending" },
        {
            $set: {
                status,
                failed_at: new Date(),
                failure_reason: String(reason).slice(0, 250)
            }
        }
    );

    return Boolean(result && (result.modifiedCount > 0 || result.nModified > 0));
}

async function flag_payment_for_review(payment_id, reason) {
    try {
        await Payment.updateOne(
            { _id: payment_id },
            {
                $set: {
                    review_required: true,
                    review_reason: String(reason).slice(0, 250)
                }
            }
        );
    } catch (error) {
        console.error("[PAYMENT REVIEW FLAG ERROR]", {
            payment_id: String(payment_id),
            message: error.message
        });
    }
}

async function touch_last_reconciled(payment_id) {
    try {
        await Payment.updateOne(
            { _id: payment_id },
            { $set: { last_reconciled_at: new Date() } }
        );
    } catch (error) {
        console.error("[PAYMENT RECONCILED_AT ERROR]", {
            payment_id: String(payment_id),
            message: error.message
        });
    }
}

// Reads only fields that are listed in signatureKeys.
function get_signed_value(data, key) {
    if (
        !data ||
        !Array.isArray(data.signatureKeys) ||
        !data.signatureKeys.includes(key)
    ) {
        return undefined;
    }

    return data[key];
}

function to_safe_string(value, max_length = 120) {
    if (typeof value === "string" || typeof value === "number") {
        return String(value).slice(0, max_length);
    }

    return null;
}

function build_audit_fields(event, status, data) {
    const transaction_id = to_safe_string(get_signed_value(data, "transactionId"));

    if (!event || !status || !transaction_id) {
        return null;
    }

    const amount = Number(get_signed_value(data, "amount"));

    return {
        event: event.slice(0, 40),
        status: String(status).toUpperCase().slice(0, 20),
        transaction_id,
        merchant_order_id: to_safe_string(get_signed_value(data, "merchantOrderId")),
        kashier_order_id: to_safe_string(get_signed_value(data, "kashierOrderId")),
        amount: Number.isFinite(amount) ? amount : null,
        currency: to_safe_string(get_signed_value(data, "currency"), 10),
        response_code: to_safe_string(get_signed_value(data, "transactionResponseCode"), 60)
    };
}

// Best-effort audit row for events that do not change a payment. Never throws.
async function record_webhook_event_safely(audit, payment_id, result, detail) {
    if (!audit) {
        return;
    }

    try {
        await PaymentWebhookEvent.create({
            ...audit,
            payment: payment_id || null,
            result,
            result_detail: detail ? String(detail).slice(0, 250) : null
        });
    } catch (error) {
        if (error.code !== 11000) {
            console.error("[WEBHOOK AUDIT ERROR]", {
                transaction_id: audit.transaction_id,
                message: error.message
            });
        }
    }
}

// Audit row written inside the same transaction as the payment change. Its
// unique index (event, transaction_id, status) makes a redelivery fail with
// E11000, which aborts the transaction and is reported as a duplicate.
async function write_audit_in_transaction(
    mongo_session,
    audit,
    payment_id,
    result,
    detail
) {
    if (!audit) {
        return;
    }

    const row = new PaymentWebhookEvent({
        ...audit,
        payment: payment_id,
        result,
        result_detail: detail ? String(detail).slice(0, 250) : null
    });

    await row.save({ session: mongo_session });
}

function is_duplicate_key_error(error) {
    return Boolean(error) && error.code === 11000;
}

async function ensure_transaction_not_used_elsewhere(
    mongo_session,
    transaction_id,
    payment_id
) {
    const used_transaction = await Payment.findOne({
        provider_transaction_id: transaction_id,
        _id: { $ne: payment_id }
    })
        .select("_id")
        .session(mongo_session);

    if (used_transaction) {
        throw AppError(
            "This provider transaction is already linked to another payment",
            409
        );
    }
}

// Creates, keeps or re-activates the student's course access.
// Returns { created, reactivated, duplicate_purchase }.
async function activate_subscription(payment, mongo_session) {
    const existing = await Subscription.findOne({
        student: payment.student,
        course: payment.course
    })
        .select("_id payment status")
        .session(mongo_session);

    if (!existing) {
        const subscription = new Subscription({
            student: payment.student,
            course: payment.course,
            payment: payment._id,
            price_paid: payment.amount,
            status: "active"
        });

        await subscription.save({ session: mongo_session });

        return { created: true, reactivated: false, duplicate_purchase: false };
    }

    if (existing.status === "active") {
        // Access already exists. If it came from a different payment, the
        // student paid twice for the same course.
        return {
            created: false,
            reactivated: false,
            duplicate_purchase: String(existing.payment) !== String(payment._id)
        };
    }

    // A previously revoked (refunded) subscription must come back when the
    // student buys the course again, otherwise they pay and get nothing.
    existing.status = "active";
    existing.payment = payment._id;
    existing.price_paid = payment.amount;
    existing.revoked_at = null;
    existing.revoked_reason = null;

    await existing.save({ session: mongo_session });

    return { created: false, reactivated: true, duplicate_purchase: false };
}

// ---------------------------------------------------------------------------
// Applying a verified payment outcome (shared by webhook and reconciliation)
// ---------------------------------------------------------------------------

async function apply_payment_outcome({
    payment_id,
    transaction_id,
    outcome,
    method = null,
    provider_order_id = null,
    failure_reason,
    event_key = null,
    audit = null
}) {
    const mongo_session = await mongoose.startSession();
    let result = { duplicate: false };

    try {
        await mongo_session.withTransaction(async () => {
            result = { duplicate: false };

            const current = await Payment.findById(payment_id)
                .select("+processed_webhook_events +review_reason")
                .session(mongo_session);

            if (!current) {
                throw AppError("Payment attempt was not found", 404);
            }

            if (
                event_key &&
                current.processed_webhook_events.includes(event_key)
            ) {
                result.duplicate = true;
                return;
            }

            const finish = (label, detail) => write_audit_in_transaction(
                mongo_session,
                audit,
                current._id,
                label,
                detail
            );

            // A late "success" must never resurrect a refunded payment.
            if (current.status === "refunded") {
                result.duplicate = true;
                await finish("ignored", "payment_already_refunded");
                return;
            }

            if (current.status === "succeeded") {
                result.duplicate = true;

                if (outcome === "succeeded" && current.provider_transaction_id !== transaction_id) {
                    // Two different successful transactions for one order:
                    // the student was charged twice. Keep access, flag it.
                    console.error("[KASHIER SECOND SUCCESS TRANSACTION]", {
                        merchant_order_id: current.merchant_order_id,
                        original_transaction_id: current.provider_transaction_id,
                        additional_transaction_id: transaction_id
                    });

                    current.review_required = true;
                    current.review_reason =
                        `second_successful_transaction:${transaction_id}`.slice(0, 250);
                    await current.save({ session: mongo_session });
                    await finish("review", "second_successful_transaction");
                    return;
                }

                await finish(
                    "ignored",
                    outcome === "succeeded" ? "duplicate_transaction" : "failure_after_success"
                );
                return;
            }

            if (!["pending", "expired", "failed"].includes(current.status)) {
                throw AppError("Payment attempt is no longer payable", 409);
            }

            if (
                outcome === "failed" &&
                current.status === "failed" &&
                current.provider_transaction_id === transaction_id
            ) {
                result.duplicate = true;
                await finish("ignored", "duplicate_failure");
                return;
            }

            await ensure_transaction_not_used_elsewhere(
                mongo_session,
                transaction_id,
                current._id
            );

            current.provider_transaction_id = transaction_id;
            current.payment_method = typeof method === "string" ? method : null;

            if (typeof provider_order_id === "string" && !current.provider_order_id) {
                current.provider_order_id = provider_order_id;
            }

            if (event_key) {
                current.processed_webhook_events.push(event_key);
            }

            let detail = null;

            if (outcome === "succeeded") {
                current.paid_at = new Date();
                current.failed_at = null;
                current.failure_reason = null;

                if ((current.refunded_amount || 0) >= current.amount) {
                    // The refund event arrived before the payment event.
                    current.status = "refunded";
                    current.review_required = true;
                    current.review_reason = "refund_arrived_before_payment_confirmation";
                    detail = "already_refunded_before_success";
                } else {
                    current.status = "succeeded";

                    const subscription = await activate_subscription(current, mongo_session);

                    // The student now owns the course. Any other open attempt
                    // for it is obsolete: close it so it is not shown as
                    // "pending" forever and cannot be paid by mistake. A late
                    // payment on it is still accepted (and flagged as a
                    // duplicate purchase) because expired attempts stay payable.
                    await Payment.updateMany(
                        {
                            student: current.student,
                            course: current.course,
                            status: "pending",
                            _id: { $ne: current._id }
                        },
                        {
                            $set: {
                                status: "expired",
                                failed_at: new Date(),
                                failure_reason: "Superseded by a successful payment for the same course"
                            }
                        },
                        { session: mongo_session }
                    );

                    if (subscription.duplicate_purchase) {
                        current.review_required = true;
                        current.review_reason = "duplicate_purchase_active_subscription_exists";
                        detail = "duplicate_purchase";
                    } else if (subscription.reactivated) {
                        detail = "subscription_reactivated";
                    }
                }
            } else {
                current.status = "failed";
                current.failed_at = new Date();
                current.failure_reason = String(failure_reason).slice(0, 250);
            }

            await current.save({ session: mongo_session });
            await finish(detail ? "review" : "applied", detail);
        }, TRANSACTION_OPTIONS);
    } finally {
        await mongo_session.endSession();
    }

    return result;
}

// Applies a verified refund / void / reversal.
async function apply_reversal_event({ payment_id, amount, audit }) {
    const mongo_session = await mongoose.startSession();
    let result = { duplicate: false };

    try {
        await mongo_session.withTransaction(async () => {
            result = { duplicate: false };

            const current = await Payment.findById(payment_id)
                .select("+review_reason")
                .session(mongo_session);

            if (!current) {
                throw AppError("Payment attempt was not found", 404);
            }

            const plan = compute_refund_state(
                current.amount,
                current.refunded_amount,
                amount
            );

            if (!plan) {
                throw AppError("Refund amount is not valid", 409);
            }

            current.refunded_amount = plan.refunded_total;
            current.refunded_at = new Date();

            let label = "refund_applied";
            let detail = plan.fully_refunded ? "full_refund" : "partial_refund";

            if (plan.fully_refunded) {
                if (current.status === "succeeded") {
                    current.status = "refunded";

                    // Only the subscription created by THIS payment is touched,
                    // so refunding a duplicate purchase keeps the original access.
                    const subscription = await Subscription.findOne({
                        payment: current._id,
                        status: "active"
                    })
                        .select("_id payment status price_paid")
                        .session(mongo_session);

                    if (subscription) {
                        // The student may have paid twice. If another paid,
                        // non-refunded attempt still covers this course, the
                        // access must survive: point it at that payment
                        // instead of revoking money-backed access.
                        const other_paid = await Payment.findOne({
                            student: current.student,
                            course: current.course,
                            status: "succeeded",
                            _id: { $ne: current._id }
                        })
                            .select("_id amount")
                            .session(mongo_session);

                        if (other_paid) {
                            subscription.payment = other_paid._id;
                            subscription.price_paid = other_paid.amount;
                            await subscription.save({ session: mongo_session });
                            detail = "full_refund_access_kept_other_payment";
                        } else {
                            subscription.status = "revoked";
                            subscription.revoked_at = new Date();
                            subscription.revoked_reason = "Payment was refunded";
                            await subscription.save({ session: mongo_session });
                        }
                    }
                } else if (current.status === "refunded") {
                    current.review_required = true;
                    current.review_reason = "refund_after_full_refund";
                    label = "review";
                    detail = "refund_after_full_refund";
                } else {
                    // Refund for a payment we have not confirmed yet. Access is
                    // blocked later by the success path (refunded_amount check).
                    current.review_required = true;
                    current.review_reason = "refund_before_payment_confirmation";
                    label = "review";
                    detail = "refund_before_payment_confirmation";
                }
            } else {
                // Partial refunds keep access. The product policy decides
                // whether to revoke, so a human is asked to review.
                current.review_required = true;
                current.review_reason = "partial_refund_requires_policy_decision";
                label = "review";
            }

            await current.save({ session: mongo_session });
            await write_audit_in_transaction(
                mongo_session,
                audit,
                current._id,
                label,
                detail
            );
        }, TRANSACTION_OPTIONS);
    } finally {
        await mongo_session.endSession();
    }

    return result;
}

// ---------------------------------------------------------------------------
// Reconciliation (student-triggered and scheduled)
// ---------------------------------------------------------------------------

async function reconcile_payment_document(payment) {
    if (payment.status === "succeeded") {
        return { reconciliation_status: "already_confirmed" };
    }

    if (payment.status === "refunded") {
        return { reconciliation_status: "already_refunded" };
    }

    let order;

    try {
        order = await get_kashier_order_by_merchant_order_id(payment);
    } catch (error) {
        console.error("[KASHIER ORDER RECONCILIATION ERROR]", {
            merchant_order_id: payment.merchant_order_id,
            status_code: error.statusCode || null,
            message: error.message
        });
        throw error;
    }

    await touch_last_reconciled(payment._id);

    if (!order) {
        return { reconciliation_status: "not_found" };
    }

    const config = get_kashier_config();
    const result = evaluate_kashier_order_reconciliation(
        order,
        payment,
        config.merchant_id
    );

    if (result.outcome === "mismatch") {
        console.error("[KASHIER ORDER RECONCILIATION MISMATCH]", {
            merchant_order_id: payment.merchant_order_id,
            reason: result.reason
        });

        await flag_payment_for_review(
            payment._id,
            `reconciliation_mismatch:${result.reason}`
        );

        return { reconciliation_status: "manual_review" };
    }

    if (result.outcome === "pending") {
        console.info("[KASHIER ORDER RECONCILIATION PENDING]", {
            merchant_order_id: payment.merchant_order_id,
            reason: result.reason
        });

        if (REVIEW_REASONS_FROM_RECONCILIATION.has(result.reason)) {
            await flag_payment_for_review(
                payment._id,
                `reconciliation:${result.reason}`
            );
        }

        return { reconciliation_status: "pending" };
    }

    const applied = await apply_payment_outcome({
        payment_id: payment._id,
        transaction_id: String(result.transaction.transactionId),
        outcome: result.outcome,
        method: typeof result.transaction.method === "string"
            ? result.transaction.method
            : null,
        failure_reason: "Payment failure was confirmed by Kashier order reconciliation"
    });

    console.info("[KASHIER ORDER RECONCILIATION APPLIED]", {
        merchant_order_id: payment.merchant_order_id,
        transaction_id: result.transaction.transactionId,
        outcome: result.outcome,
        duplicate: applied.duplicate
    });

    return {
        reconciliation_status: result.outcome === "succeeded"
            ? "confirmed"
            : "failed"
    };
}

// Detects refunds whose webhook never reached us. Without this a student who
// was refunded from the Kashier dashboard would keep the course forever.
//   - order fully refunded  -> same effect as a refund webhook (access revoked)
//   - order partly refunded -> only flagged, the partial-refund policy decision
//     belongs to a human and the real webhook may still arrive (applying it
//     here as well would count the same refund twice).
async function reconcile_succeeded_payment_refund(payment) {
    if (payment.status !== "succeeded") {
        return { refund_status: "not_applicable" };
    }

    const order = await get_kashier_order_by_merchant_order_id(payment);

    await touch_last_reconciled(payment._id);

    if (!order) {
        return { refund_status: "order_not_found" };
    }

    const config = get_kashier_config();

    if (
        (order.merchantId && String(order.merchantId) !== String(config.merchant_id)) ||
        String(order.merchantOrderId || "") !== payment.merchant_order_id
    ) {
        await flag_payment_for_review(payment._id, "refund_sync_order_identity_mismatch");
        return { refund_status: "manual_review" };
    }

    const payment_minor = to_minor_units(payment.amount);

    // Kashier lists REVERSED among its order statuses: the whole transaction
    // was reversed/voided and the money went back to the student, even when
    // totalRefundedAmount is not filled in. Treat it as a full refund.
    const order_was_reversed =
        String(order.status || "").toUpperCase() === "REVERSED";

    const refunded_minor = order_was_reversed
        ? payment_minor
        : get_order_refunded_minor(order);
    const known_minor = to_minor_units(payment.refunded_amount || 0);

    if (refunded_minor === null || payment_minor === null || known_minor === null) {
        await flag_payment_for_review(payment._id, "refund_sync_unreadable_refund_amount");
        return { refund_status: "manual_review" };
    }

    if (refunded_minor > payment_minor) {
        await flag_payment_for_review(payment._id, "refund_sync_refund_exceeds_payment");
        return { refund_status: "manual_review" };
    }

    if (refunded_minor <= known_minor) {
        return { refund_status: "in_sync" };
    }

    if (refunded_minor < payment_minor) {
        if (!payment.review_required) {
            await flag_payment_for_review(
                payment._id,
                "partial_refund_detected_by_reconciliation"
            );
        }

        return { refund_status: "partial_refund_flagged" };
    }

    const synthetic_transaction_id =
        `SYNC-${String(payment._id)}-${refunded_minor}`.slice(0, 120);

    try {
        await apply_reversal_event({
            payment_id: payment._id,
            amount: (refunded_minor - known_minor) / 100,
            audit: {
                event: "refund_sync",
                status: "SUCCESS",
                transaction_id: synthetic_transaction_id,
                merchant_order_id: payment.merchant_order_id,
                kashier_order_id: to_safe_string(order.orderReference),
                amount: refunded_minor / 100,
                currency: payment.currency,
                response_code: null
            }
        });
    } catch (error) {
        // The synthetic audit key already exists: an earlier sweep applied it.
        if (!is_duplicate_key_error(error)) {
            throw error;
        }
    }

    return { refund_status: "full_refund_applied" };
}

async function reconcile_my_payment_service(student_id, payment_id) {
    const payment = await Payment.findOne({
        _id: payment_id,
        student: student_id,
        provider: "kashier"
    });

    if (!payment) {
        throw AppError("Payment not found", 404);
    }

    const checked_recently =
        payment.last_reconciled_at &&
        Date.now() - new Date(payment.last_reconciled_at).getTime() < RECONCILE_COOLDOWN_MS;

    // Protects Kashier's orders API (and our rate limit budget) from a
    // client that polls faster than the answer can change.
    if (checked_recently && payment.status !== "succeeded" && payment.status !== "refunded") {
        return {
            ...await get_my_payment_service(student_id, payment_id),
            reconciliation_status: "recently_checked"
        };
    }

    const { reconciliation_status } = await reconcile_payment_document(payment);

    return {
        ...await get_my_payment_service(student_id, payment_id),
        reconciliation_status
    };
}

// Scheduled safety net for webhooks that never arrived. Run it from cron:
//   node scripts/reconcile_pending_payments.js
async function sweep_pending_payments_service({
    now = new Date(),
    min_age_minutes = 5,
    max_age_days = 7,
    recheck_minutes = 15,
    limit = 50,
    refund_check_days = 30,
    refund_recheck_hours = 6,
    // A run that cannot finish in this time stops cleanly and the next run
    // continues (rows it did not reach are still due). Keeps runs from piling
    // up on top of each other when Kashier is slow.
    max_runtime_ms = 4 * 60 * 1000,
    // When this many provider calls in a row fail because Kashier is
    // unreachable / rate-limiting / rejecting our key, stop instead of waiting
    // for a timeout on every remaining row.
    max_consecutive_provider_errors = 5
} = {}) {
    const oldest = new Date(now.getTime() - max_age_days * 24 * 60 * 60 * 1000);
    const newest = new Date(now.getTime() - min_age_minutes * 60 * 1000);
    const recheck_before = new Date(now.getTime() - recheck_minutes * 60 * 1000);

    // Abandoned checkouts are the most common unpaid case, so re-asking
    // Kashier about each of them every few minutes for a week would burn the
    // orders-API budget for nothing. Young attempts are checked often, old
    // ones progressively less often.
    const HOUR = 60 * 60 * 1000;
    const age_tier = (from_ms, to_ms, every_ms) => ({
        createdAt: {
            $gte: new Date(Math.max(oldest.getTime(), now.getTime() - to_ms)),
            $lte: new Date(Math.min(newest.getTime(), now.getTime() - from_ms))
        },
        $or: [
            { last_reconciled_at: null },
            { last_reconciled_at: { $lt: new Date(now.getTime() - every_ms) } }
        ]
    });

    // Attempts that never received a Kashier session cannot have been paid.
    // Close them without any network call.
    const abandoned_result = await Payment.updateMany(
        {
            provider: "kashier",
            status: "pending",
            provider_session_id: null,
            createdAt: { $lte: new Date(now.getTime() - SESSION_CREATION_GRACE_MS) }
        },
        {
            $set: {
                status: "failed",
                failed_at: now,
                failure_reason: "Payment session was not recorded"
            }
        }
    );

    const candidates = await Payment.find({
        provider: "kashier",
        status: { $in: ["pending", "expired"] },
        provider_session_id: { $exists: true, $ne: null },
        $or: [
            age_tier(0, 2 * HOUR, recheck_minutes * 60 * 1000),
            age_tier(2 * HOUR, 24 * HOUR, 2 * HOUR),
            age_tier(24 * HOUR, max_age_days * 24 * HOUR, 24 * HOUR)
        ]
    })
        .sort({ createdAt: 1 })
        .limit(limit);

    // A payment that was marked failed can still be paid late (Kashier may
    // deliver SUCCESS after FAILURE). Look at each recent failed attempt once.
    const failed_once = await Payment.find({
        provider: "kashier",
        status: "failed",
        provider_session_id: { $exists: true, $ne: null },
        createdAt: { $gte: oldest, $lte: newest },
        last_reconciled_at: null
    })
        .sort({ createdAt: 1 })
        .limit(limit);

    // Lost refund webhooks: re-check recently paid orders every few hours.
    const refund_window_start = new Date(
        now.getTime() - refund_check_days * 24 * 60 * 60 * 1000
    );
    const refund_recheck_before = new Date(
        now.getTime() - refund_recheck_hours * 60 * 60 * 1000
    );

    const paid_to_recheck = await Payment.find({
        provider: "kashier",
        status: "succeeded",
        paid_at: { $gte: refund_window_start },
        $or: [
            { last_reconciled_at: null },
            { last_reconciled_at: { $lt: refund_recheck_before } }
        ]
    })
        .sort({ paid_at: 1 })
        .limit(limit);

    const summary = {
        checked: 0,
        confirmed: 0,
        failed: 0,
        expired: 0,
        manual_review: 0,
        abandoned_closed: Number(
            (abandoned_result && abandoned_result.modifiedCount) || 0
        ),
        refunds_revoked: 0,
        refunds_flagged: 0,
        errors: 0,
        // null | "time_budget" | "provider_unavailable"
        stopped_reason: null
    };

    const started_at = Date.now();
    let consecutive_provider_errors = 0;

    const should_stop = () => {
        if (consecutive_provider_errors >= max_consecutive_provider_errors) {
            summary.stopped_reason = "provider_unavailable";
            return true;
        }

        if (Date.now() - started_at >= max_runtime_ms) {
            summary.stopped_reason = "time_budget";
            return true;
        }

        return false;
    };

    const note_provider_result = (error) => {
        if (!error) {
            consecutive_provider_errors = 0;
        } else if (error.provider_unavailable) {
            consecutive_provider_errors += 1;
        } else {
            // A database or logic error says nothing about Kashier's health.
            consecutive_provider_errors = 0;
        }
    };

    for (const payment of paid_to_recheck) {
        if (should_stop()) {
            break;
        }

        summary.checked += 1;

        try {
            const { refund_status } = await reconcile_succeeded_payment_refund(payment);

            note_provider_result(null);

            if (refund_status === "full_refund_applied") summary.refunds_revoked += 1;
            if (
                refund_status === "partial_refund_flagged" ||
                refund_status === "manual_review"
            ) {
                summary.refunds_flagged += 1;
            }
        } catch (error) {
            note_provider_result(error);
            summary.errors += 1;
            console.error("[PAYMENT REFUND SWEEP ERROR]", {
                merchant_order_id: payment.merchant_order_id,
                message: error.message
            });

            // Back off on this row so it cannot starve the rest of the queue.
            await touch_last_reconciled(payment._id);
        }
    }

    for (const payment of [...candidates, ...failed_once]) {
        if (should_stop()) {
            break;
        }

        summary.checked += 1;

        try {
            const { reconciliation_status } = await reconcile_payment_document(payment);

            note_provider_result(null);

            if (reconciliation_status === "confirmed") summary.confirmed += 1;
            if (reconciliation_status === "failed") summary.failed += 1;
            if (reconciliation_status === "manual_review") summary.manual_review += 1;

            // No order at Kashier and the session lifetime is over: nobody paid.
            if (
                reconciliation_status === "not_found" &&
                payment.status === "pending" &&
                payment.expires_at < now
            ) {
                const closed = await close_pending_payment(
                    payment._id,
                    "expired",
                    "Payment session expired without an order"
                );

                if (closed) summary.expired += 1;
            }
        } catch (error) {
            note_provider_result(error);
            summary.errors += 1;
            console.error("[PAYMENT SWEEP ERROR]", {
                merchant_order_id: payment.merchant_order_id,
                message: error.message
            });

            await touch_last_reconciled(payment._id);
        }
    }

    if (summary.stopped_reason) {
        console.warn("[PAYMENT SWEEP STOPPED EARLY]", {
            reason: summary.stopped_reason,
            checked: summary.checked
        });
    }

    return summary;
}

// ---------------------------------------------------------------------------
// Creating a payment
// ---------------------------------------------------------------------------

function build_reused_payload(payment) {
    return {
        ...format_payment(payment),
        checkout_url: payment.checkout_url,
        reused: true
    };
}

// The previous attempt's session ran out. Make sure the student did not pay
// at the last second before allowing a new attempt.
async function close_expired_pending_payment(payment) {
    if (!payment.provider_session_id) {
        await close_pending_payment(
            payment._id,
            "failed",
            "Payment session was not recorded"
        );
        return;
    }

    // 1) Ask Kashier's orders API (authoritative). If the student did pay,
    //    this grants access right now.
    let reconciliation_status = null;

    try {
        ({ reconciliation_status } = await reconcile_payment_document(payment));
    } catch (error) {
        console.error("[EXPIRED PAYMENT RECONCILE FAILED]", {
            merchant_order_id: payment.merchant_order_id,
            message: error.message
        });
    }

    if (reconciliation_status === "confirmed") {
        throw AppError("You already have an active subscription for this course", 409);
    }

    if (reconciliation_status === "failed") {
        return;
    }

    if (reconciliation_status === "manual_review") {
        throw AppError("Your previous payment is under review. Please contact support", 409);
    }

    // Kashier has no order for this merchant_order_id and our own session
    // lifetime is over: nobody paid. Do not depend on the session endpoint
    // here, otherwise an unexpected session response would lock the student
    // out of this course forever. A late success is still accepted by the
    // webhook for expired payments.
    if (reconciliation_status === "not_found") {
        await close_pending_payment(
            payment._id,
            "expired",
            "Previous payment session expired without an order"
        );
        return;
    }

    // 2) Fall back to the session status.
    const session = await get_kashier_session(payment);
    const status = String(session.status || "").toUpperCase();

    if (SESSION_SUCCESS_STATUSES.includes(status)) {
        throw AppError("Your previous payment was completed and is waiting for confirmation", 409);
    }

    if (SESSION_FAILED_STATUSES.includes(status)) {
        await close_pending_payment(payment._id, "failed", "Previous payment session was not completed");
        return;
    }

    if (SESSION_DEAD_STATUSES.includes(status)) {
        await close_pending_payment(payment._id, "expired", "Previous payment session was not completed");
        return;
    }

    if (SESSION_OPEN_STATUSES.includes(status)) {
        // Our clock says the session is over and Kashier has no order for it
        // (reconciliation returned not_found): nobody completed a payment.
        // A late success is still accepted by the webhook for expired payments.
        if (reconciliation_status === "not_found") {
            await close_pending_payment(payment._id, "expired", "Previous payment session expired");
            return;
        }

        throw AppError("Your previous payment is still being processed", 409);
    }

    throw AppError("Could not confirm the previous payment status", 503);
}

// Decides what to do with an existing pending payment.
// Returns a payload to hand back to the student, or null when the old attempt
// was closed and a new one may be created.
async function resolve_existing_pending_payment(pending_payment, course) {
    const now = Date.now();

    // The teacher changed the price after this attempt was created. Never
    // hand the student a checkout link for a stale amount. A late payment on
    // the old link is still honoured by the webhook for the amount that was
    // actually charged.
    if (
        pending_payment.status === "pending" &&
        course &&
        pending_payment.amount !== course.price
    ) {
        const closed_for_price = await close_pending_payment(
            pending_payment._id,
            "expired",
            "Course price changed after this attempt was created"
        );

        if (closed_for_price) {
            return null;
        }
    }

    if (pending_payment.expires_at > new Date(now)) {
        if (!pending_payment.checkout_url) {
            const age = now - new Date(pending_payment.createdAt).getTime();

            if (age >= SESSION_CREATION_GRACE_MS) {
                // The server died between creating the row and the session.
                await close_pending_payment(
                    pending_payment._id,
                    "failed",
                    "Payment session was not recorded"
                );
                return null;
            }

            // Another request is creating the session right now: wait for it.
            const deadline = now + SESSION_WAIT_MS;

            while (Date.now() < deadline) {
                await sleep(SESSION_WAIT_STEP_MS);

                const refreshed = await Payment.findById(pending_payment._id)
                    .select("+checkout_url");

                if (!refreshed || refreshed.status !== "pending") {
                    return null;
                }

                if (refreshed.checkout_url) {
                    return build_reused_payload(refreshed);
                }
            }

            throw AppError("A payment session is being created. Please try again shortly", 409);
        }

        // Best effort: a dead Kashier session (failed attempt whose webhook
        // was lost) must not trap the student on a useless link. Any problem
        // with this optional check (network, unexpected response shape) is
        // swallowed so it can never block a legitimate payment.
        let session_state = null;

        try {
            const session = await get_kashier_session(pending_payment);
            const status = String(session.status || "").toUpperCase();

            if (SESSION_SUCCESS_STATUSES.includes(status)) {
                session_state = "success";
            } else if (SESSION_FAILED_STATUSES.includes(status)) {
                session_state = "failed";
            } else if (SESSION_DEAD_STATUSES.includes(status)) {
                session_state = "expired";
            }
        } catch (error) {
            console.warn("[PENDING SESSION CHECK SKIPPED]", {
                merchant_order_id: pending_payment.merchant_order_id,
                message: error.message
            });
        }

        if (session_state === "success") {
            let reconciliation_status = null;

            try {
                ({ reconciliation_status } = await reconcile_payment_document(pending_payment));
            } catch (error) {
                console.warn("[PENDING RECONCILE SKIPPED]", {
                    merchant_order_id: pending_payment.merchant_order_id,
                    message: error.message
                });
            }

            if (reconciliation_status === "confirmed") {
                throw AppError("You already have an active subscription for this course", 409);
            }

            throw AppError("Your previous payment was completed and is waiting for confirmation", 409);
        }

        if (session_state === "failed" || session_state === "expired") {
            await close_pending_payment(
                pending_payment._id,
                session_state === "failed" ? "failed" : "expired",
                "Previous payment session was not completed"
            );
            return null;
        }

        return build_reused_payload(pending_payment);
    }

    await close_expired_pending_payment(pending_payment);

    return null;
}

async function create_new_payment(student, course) {
    const payment = new Payment({
        student: student._id,
        course: course._id,
        provider: "kashier",
        amount: course.price,
        currency: "EGP",
        status: "pending",
        merchant_order_id: `EDUAI-${Date.now()}-${crypto.randomBytes(6).toString("hex")}`,
        expires_at: new Date(Date.now() + PAYMENT_SESSION_MINUTES * 60 * 1000)
    });

    try {
        await payment.save();
    } catch (error) {
        if (is_duplicate_key_error(error)) {
            // Another request won the race for the single open attempt.
            const conflict = AppError("You already have a pending payment for this course", 409);
            conflict.pending_race = true;
            throw conflict;
        }

        throw error;
    }

    // A webhook may have granted access between our first check and the insert
    // above. Do not open a second checkout for a course the student now owns.
    const access_now = await Subscription.findOne({
        student: student._id,
        course: course._id,
        status: "active"
    }).select("_id");

    if (access_now) {
        await close_pending_payment(
            payment._id,
            "expired",
            "Student already has access to this course"
        );

        throw AppError("You already have an active subscription for this course", 409);
    }

    try {
        const session = await create_kashier_session(payment, student);

        payment.provider_session_id = session.provider_session_id;
        payment.checkout_url = session.checkout_url;
        payment.expires_at = session.expires_at;

        await payment.save();
    } catch (error) {
        try {
            await close_pending_payment(
                payment._id,
                "failed",
                "Could not create payment session"
            );
        } catch (save_error) {
            console.error("[PAYMENT FAILURE UPDATE ERROR]", save_error.message);
        }

        if (error.statusCode) {
            throw error;
        }

        console.error("[KASHIER SESSION ERROR]", error.message);
        throw AppError("Could not start the payment process. Please try again", 502);
    }

    return {
        ...format_payment(payment),
        checkout_url: payment.checkout_url,
        reused: false
    };
}

async function create_payment_service(student_id, course_id) {
    const student = await User.findOne({
        _id: student_id,
        role: "student",
        account_status: "active"
    }).select("_id email");

    if (!student) {
        throw AppError("Active student account is required", 403);
    }

    const course = await ensure_course_can_be_purchased(course_id);

    const subscription = await Subscription.findOne({
        student: student._id,
        course: course._id,
        status: "active"
    }).select("_id");

    if (subscription) {
        throw AppError("You already have an active subscription for this course", 409);
    }

    // Two passes: the second one only happens when a concurrent request
    // created the pending payment between our read and our insert.
    for (let pass = 0; pass < 2; pass += 1) {
        const pending_payment = await Payment.findOne({
            student: student._id,
            course: course._id,
            status: "pending"
        }).select("+checkout_url");

        if (pending_payment) {
            const reusable = await resolve_existing_pending_payment(
                pending_payment,
                course
            );

            if (reusable) {
                return reusable;
            }
        }

        try {
            return await create_new_payment(student, course);
        } catch (error) {
            if (error.pending_race && pass === 0) {
                continue;
            }

            throw error;
        }
    }

    throw AppError("You already have a pending payment for this course", 409);
}

// ---------------------------------------------------------------------------
// Webhook
// ---------------------------------------------------------------------------

// A signed event that the rules refuse to apply is answered with 409, and
// Kashier treats 409 as "delivered": it will never retry. Without a trace the
// money movement would exist only in the Kashier dashboard. So the payment is
// flagged for a human and the refusal is written to the audit trail.
// (4xx/5xx other than 409 are retried by Kashier, so they need no trace.)
// The row uses its own event name so it can never occupy the unique audit key
// that a later, valid delivery of the same transaction needs.
async function leave_trace_for_unapplied_event(payment_id, audit, transaction_id, error) {
    if (!error || error.statusCode !== 409) {
        return;
    }

    await flag_payment_for_review(
        payment_id,
        `webhook_not_applied:${transaction_id}:${error.message}`
    );

    if (audit) {
        await record_webhook_event_safely(
            { ...audit, event: `${audit.event}:not_applied`.slice(0, 40) },
            payment_id,
            "rejected",
            error.message
        );
    }
}

async function process_kashier_webhook_service(
    webhook_body,
    received_signature
) {
    const data = webhook_body.data;
    const event = normalize_event(webhook_body.event);

    // Verify the signature before processing or ignoring any event. Every
    // field the service relies on must be part of the signed payload.
    if (
        !verify_kashier_webhook_signature(
            data,
            received_signature,
            get_required_signed_fields(event)
        )
    ) {
        throw AppError("Invalid Kashier webhook signature", 401);
    }

    const status = String(get_signed_value(data, "status") ?? data.status ?? "")
        .toUpperCase();
    const audit = build_audit_fields(event, status, data);
    const { action, reason } = classify_webhook(
        event,
        status,
        get_signed_value(data, "transactionResponseCode")
    );

    if (action === "ignore") {
        console.info("[KASHIER WEBHOOK IGNORED]", {
            event,
            status,
            reason,
            transaction_id: audit ? audit.transaction_id : null
        });

        // An "unknown outcome" failure must not occupy the unique audit key of
        // the final FAILURE/SUCCESS that Kashier may still send for the same
        // transaction, so it is stored under its own event name.
        const ignored_audit = audit && reason === "indeterminate_failure_code"
            ? { ...audit, event: `${audit.event}:indeterminate`.slice(0, 40) }
            : audit;

        await record_webhook_event_safely(ignored_audit, null, "ignored", reason);

        return { ignored: true, duplicate: false };
    }

    const transaction_id = audit.transaction_id;
    const merchant_order_id = String(data.merchantOrderId);

    const payment = await Payment.findOne({
        merchant_order_id,
        provider: "kashier"
    }).select("+processed_webhook_events");

    if (!payment) {
        console.error("[KASHIER WEBHOOK NOT MATCHED]", {
            merchant_order_id,
            transaction_id,
            reason: "payment_not_found"
        });

        await record_webhook_event_safely(audit, null, "rejected", "payment_not_found");

        throw AppError("Signed Kashier event does not match a stored payment", 409);
    }

    if (data.currency !== payment.currency) {
        console.error("[KASHIER WEBHOOK PAYMENT MISMATCH]", {
            merchant_order_id,
            transaction_id,
            received_currency: data.currency,
            expected_currency: payment.currency
        });

        await flag_payment_for_review(payment._id, `webhook_currency_mismatch:${transaction_id}`);
        await record_webhook_event_safely(audit, payment._id, "mismatch", "currency_mismatch");

        throw AppError("Payment amount or currency does not match the original payment", 409);
    }

    if (action === "reversal_success") {
        if (!reversal_amount_is_valid(payment.amount, data.amount)) {
            console.error("[KASHIER WEBHOOK REVERSAL MISMATCH]", {
                merchant_order_id,
                transaction_id,
                received_amount: data.amount,
                payment_amount: payment.amount
            });

            await flag_payment_for_review(payment._id, `reversal_amount_invalid:${transaction_id}`);
            await record_webhook_event_safely(audit, payment._id, "mismatch", "reversal_amount_invalid");

            throw AppError("Reversal amount does not match the original payment", 409);
        }

        let reversal_result;

        try {
            reversal_result = await apply_reversal_event({
                payment_id: payment._id,
                amount: data.amount,
                audit
            });
        } catch (error) {
            if (is_duplicate_key_error(error)) {
                return { ignored: false, duplicate: true };
            }

            await leave_trace_for_unapplied_event(payment._id, audit, transaction_id, error);

            throw error;
        }

        console.info("[KASHIER WEBHOOK REVERSAL PROCESSED]", {
            merchant_order_id,
            transaction_id,
            event
        });

        return { ignored: false, duplicate: reversal_result.duplicate };
    }

    // payment_success / payment_failure from here on.
    if (!amount_matches(data.amount, payment.amount)) {
        console.error("[KASHIER WEBHOOK PAYMENT MISMATCH]", {
            merchant_order_id,
            transaction_id,
            received_amount: data.amount,
            expected_amount: payment.amount
        });

        await flag_payment_for_review(payment._id, `webhook_amount_mismatch:${transaction_id}`);
        await record_webhook_event_safely(audit, payment._id, "mismatch", "amount_mismatch");

        throw AppError("Payment amount or currency does not match the original payment", 409);
    }

    if (
        action === "payment_success" &&
        !is_kashier_success_response_code(data.transactionResponseCode)
    ) {
        console.error("[KASHIER WEBHOOK UNAPPROVED SUCCESS CODE]", {
            merchant_order_id,
            transaction_id,
            transaction_response_code: data.transactionResponseCode
        });

        await flag_payment_for_review(payment._id, `unapproved_success_code:${transaction_id}`);
        await record_webhook_event_safely(audit, payment._id, "mismatch", "unapproved_success_code");

        throw AppError(
            "Kashier marked the payment successful but returned an unapproved response code",
            409
        );
    }

    const outcome = action === "payment_success" ? "succeeded" : "failed";
    const event_key = `${transaction_id}:${status}`;

    let applied;

    try {
        applied = await apply_payment_outcome({
            payment_id: payment._id,
            transaction_id,
            outcome,
            method: get_signed_value(data, "method"),
            provider_order_id: get_signed_value(data, "kashierOrderId"),
            failure_reason: "Payment was declined or failed at the provider",
            event_key,
            audit
        });
    } catch (error) {
        if (is_duplicate_key_error(error)) {
            // The audit row for this exact delivery already exists.
            return { ignored: false, duplicate: true };
        }

        await leave_trace_for_unapplied_event(payment._id, audit, transaction_id, error);

        throw error;
    }

    console.info("[KASHIER WEBHOOK PROCESSED]", {
        merchant_order_id,
        transaction_id,
        provider_status: status,
        payment_status: outcome,
        duplicate: applied.duplicate
    });

    return { ignored: false, duplicate: applied.duplicate };
}

// ---------------------------------------------------------------------------
// Admin: review queue
// ---------------------------------------------------------------------------

const ADMIN_PAYMENT_FIELDS =
    "student course provider amount currency status merchant_order_id provider_order_id provider_transaction_id payment_method refunded_amount refunded_at review_required review_resolved_at last_reconciled_at expires_at paid_at failed_at createdAt updatedAt +review_reason +failure_reason +review_note";

function format_admin_payment(payment) {
    return {
        ...format_payment(payment),
        student: payment.student,
        provider_order_id: payment.provider_order_id || null,
        review_required: Boolean(payment.review_required),
        review_reason: payment.review_reason || null,
        review_note: payment.review_note || null,
        review_resolved_at: payment.review_resolved_at || null,
        failure_reason: payment.failure_reason || null,
        last_reconciled_at: payment.last_reconciled_at || null
    };
}

async function list_review_payments_service(page, limit) {
    const filter = { review_required: true };
    const skip = (page - 1) * limit;

    const [payments, total_payments] = await Promise.all([
        Payment.find(filter)
            .select(ADMIN_PAYMENT_FIELDS)
            .populate("student", "name email")
            .populate("course", "title")
            .sort({ createdAt: -1, _id: -1 })
            .skip(skip)
            .limit(limit),
        Payment.countDocuments(filter)
    ]);

    return {
        payments: payments.map(format_admin_payment),
        pagination: {
            current_page: page,
            limit,
            total_payments,
            total_pages: Math.ceil(total_payments / limit)
        }
    };
}

async function resolve_payment_review_service(admin_id, payment_id, note) {
    const result = await Payment.updateOne(
        { _id: payment_id, review_required: true },
        {
            $set: {
                review_required: false,
                review_resolved_at: new Date(),
                review_resolved_by: admin_id,
                review_note: note ? String(note).slice(0, 250) : null
            }
        }
    );

    if (!result || !(result.modifiedCount > 0 || result.nModified > 0)) {
        throw AppError("Payment is not waiting for review", 404);
    }

    console.info("[PAYMENT REVIEW RESOLVED]", {
        payment_id: String(payment_id),
        admin_id: String(admin_id)
    });

    const payment = await Payment.findById(payment_id)
        .select(ADMIN_PAYMENT_FIELDS);

    return format_admin_payment(payment);
}

// Lets support force a fresh look at Kashier for any payment (no cooldown).
async function admin_reconcile_payment_service(payment_id) {
    const payment = await Payment.findOne({
        _id: payment_id,
        provider: "kashier"
    });

    if (!payment) {
        throw AppError("Payment not found", 404);
    }

    let outcome;

    if (payment.status === "succeeded") {
        outcome = (await reconcile_succeeded_payment_refund(payment)).refund_status;
    } else if (payment.status === "refunded") {
        outcome = "already_refunded";
    } else {
        outcome = (await reconcile_payment_document(payment)).reconciliation_status;
    }

    const fresh = await Payment.findById(payment_id)
        .select(ADMIN_PAYMENT_FIELDS);

    return { ...format_admin_payment(fresh), reconciliation_status: outcome };
}

// ---------------------------------------------------------------------------
// Read endpoints
// ---------------------------------------------------------------------------

async function get_my_payments_service(student_id, page, limit) {
    const skip = (page - 1) * limit;

    const [payments, total_payments] = await Promise.all([
        Payment.find({ student: student_id })
            .select("student course provider amount currency status merchant_order_id provider_transaction_id payment_method refunded_amount refunded_at expires_at paid_at failed_at createdAt updatedAt")
            .populate("course", "title")
            .sort({ createdAt: -1, _id: -1 })
            .skip(skip)
            .limit(limit)
            .lean(),
        Payment.countDocuments({ student: student_id })
    ]);

    return {
        payments,
        pagination: {
            current_page: page,
            limit,
            total_payments,
            total_pages: Math.ceil(total_payments / limit)
        }
    };
}

async function get_my_payment_service(student_id, payment_id) {
    const payment = await Payment.findOne({
        _id: payment_id,
        student: student_id
    })
        .select("student course provider amount currency status merchant_order_id provider_transaction_id payment_method refunded_amount refunded_at expires_at paid_at failed_at createdAt updatedAt +checkout_url")
        .populate("course", "title");

    if (!payment) {
        throw AppError("Payment not found", 404);
    }

    // The checkout link is only useful while the session is still open.
    const link_is_usable =
        payment.status === "pending" &&
        payment.expires_at > new Date();

    return format_payment(payment, link_is_usable);
}

module.exports = {
    create_payment_service,
    process_kashier_webhook_service,
    get_my_payments_service,
    get_my_payment_service,
    reconcile_my_payment_service,
    reconcile_succeeded_payment_refund,
    sweep_pending_payments_service,
    list_review_payments_service,
    resolve_payment_review_service,
    admin_reconcile_payment_service
};

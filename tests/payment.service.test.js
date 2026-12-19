const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const mongoose = require("mongoose");

const { create_fake_database } = require("./helpers/fake_models");

process.env.KASHIER_MODE = "test";
process.env.KASHIER_PAYMENT_API_KEY = "11111";
process.env.KASHIER_SECRET_KEY = "ksk_test_secret";
process.env.KASHIER_MID = "MID-1-1";
process.env.KASHIER_MERCHANT_REDIRECT_URL = "https://example.com/payment-result";
process.env.KASHIER_WEBHOOK_URL = "https://example.com/api/payments/kashier_webhook";

const db = create_fake_database();
db.with_transactions(mongoose);

function inject_model(relative_path, model) {
    const resolved = require.resolve(relative_path);
    require.cache[resolved] = { id: resolved, filename: resolved, loaded: true, exports: model };
}

inject_model("../src/models/payment", db.models.Payment);
inject_model("../src/models/subscription", db.models.Subscription);
inject_model("../src/models/payment_webhook_event", db.models.PaymentWebhookEvent);
inject_model("../src/models/user", db.models.User);
inject_model("../src/models/course", db.models.Course);
inject_model("../src/models/class", db.models.Class);

const service = require("../src/services/payment.service");
const { Payment, Subscription, PaymentWebhookEvent, User, Course, Class } = db.models;

// ---------------------------------------------------------------- fixtures

const STUDENT_ID = "stu_1";
const COURSE_ID = "course_1";
const PRICE = 350;

async function reset_database() {
    for (const model of [Payment, Subscription, PaymentWebhookEvent, User, Course, Class]) {
        model._store().length = 0;
    }

    await new User({ _id: STUDENT_ID, email: "s@example.com", role: "student", account_status: "active" }).save();
    await new User({ _id: "teacher_1", role: "teacher", account_status: "active", approval_status: "approved" }).save();
    await new Class({ _id: "class_1", is_active: true, subjects: [] }).save();
    await new Course({ _id: COURSE_ID, teacher: "teacher_1", class: "class_1", subject_id: "sub_1", price: PRICE, is_active: true }).save();
}

// Class.findOne uses $elemMatch on subjects; the fake ignores it and returns the class.

let order_response = null;       // what GET /v3/payment/orders returns
let session_status = "CREATED";  // what GET /sessions/:id/payment returns
let session_counter = 0;

global.fetch = async (url, options = {}) => {
    const method = options.method || "GET";
    const json = (body, status = 200) => ({
        ok: status < 400,
        status,
        text: async () => JSON.stringify(body)
    });

    if (method === "POST" && url.endsWith("/v3/payment/sessions")) {
        session_counter += 1;
        return json({
            _id: `session_${session_counter}`,
            sessionUrl: `https://payments.kashier.io/session/session_${session_counter}?mode=test`
        });
    }

    if (url.includes("/v3/payment/orders")) {
        return json(order_response || { status: "SUCCESS", data: [] });
    }

    if (url.includes("/v3/payment/sessions/")) {
        const id = decodeURIComponent(url.split("/sessions/")[1].split("/")[0]);
        const payment = Payment._store().find((item) => item.provider_session_id === id);

        return json({
            data: {
                sessionId: id,
                merchantOrderId: payment ? payment.merchant_order_id : "x",
                currency: "EGP",
                amount: payment ? payment.amount : 0,
                status: session_status
            }
        });
    }

    throw new Error(`Unexpected fetch ${method} ${url}`);
};

function sign(data) {
    const payload = [...data.signatureKeys].sort().map((key) =>
        `${key}=${encodeURIComponent(String(data[key])).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)}`
    ).join("&");

    return crypto.createHmac("sha256", "11111").update(payload).digest("hex");
}

function webhook({ event = "pay", payment, status = "SUCCESS", transaction_id = "TX-1", code = "00", amount, currency = "EGP", extra = {} }) {
    const data = {
        amount: amount ?? payment.amount,
        currency,
        merchantOrderId: payment.merchant_order_id,
        kashierOrderId: "KORDER-1",
        method: "card",
        status,
        transactionId: transaction_id,
        transactionResponseCode: code,
        ...extra
    };

    data.signatureKeys = Object.keys(data).sort();

    return { body: { event, data }, signature: sign(data) };
}

async function deliver(options) {
    const { body, signature } = webhook(options);
    return service.process_kashier_webhook_service(body, signature);
}

async function new_payment() {
    const created = await service.create_payment_service(STUDENT_ID, COURSE_ID);
    return Payment._store().find((item) => String(item._id) === String(created._id));
}

async function stored(payment_id) {
    return Payment._store().find((item) => item._id === payment_id);
}

const subscriptions = () => Subscription._store();

test.beforeEach(async () => {
    await reset_database();
    order_response = null;
    session_status = "CREATED";
});

// ------------------------------------------------------------ create payment

test("creates a pending payment with a Kashier session and reuses it on the next call", async () => {
    const first = await service.create_payment_service(STUDENT_ID, COURSE_ID);

    assert.equal(first.reused, false);
    assert.equal(first.amount, PRICE);
    assert.match(first.checkout_url, /^https:\/\/payments\.kashier\.io\//);

    const second = await service.create_payment_service(STUDENT_ID, COURSE_ID);

    assert.equal(second.reused, true);
    assert.equal(second.checkout_url, first.checkout_url);
    assert.equal(Payment._store().length, 1);
});

test("a dead Kashier session is closed and a fresh one is issued instead of reusing a useless link", async () => {
    await service.create_payment_service(STUDENT_ID, COURSE_ID);
    session_status = "FAILURE";

    const next = await service.create_payment_service(STUDENT_ID, COURSE_ID);

    assert.equal(next.reused, false);
    assert.equal(Payment._store().filter((p) => p.status === "failed").length, 1);
    assert.equal(Payment._store().filter((p) => p.status === "pending").length, 1);
});

test("a broken session-status check never blocks a legitimate reuse", async () => {
    await service.create_payment_service(STUDENT_ID, COURSE_ID);

    const original_fetch = global.fetch;
    global.fetch = async (url, options) => {
        if (String(url).includes("/v3/payment/sessions/")) throw new Error("network down");
        return original_fetch(url, options);
    };

    try {
        const again = await service.create_payment_service(STUDENT_ID, COURSE_ID);
        assert.equal(again.reused, true);
    } finally {
        global.fetch = original_fetch;
    }
});

test("an abandoned pending payment without a session is closed and replaced", async () => {
    const stale = await new Payment({
        student: STUDENT_ID,
        course: COURSE_ID,
        amount: PRICE,
        merchant_order_id: "EDUAI-STALE",
        expires_at: new Date(Date.now() + 20 * 60 * 1000),
        createdAt: new Date(Date.now() - 5 * 60 * 1000)
    }).save();

    const next = await service.create_payment_service(STUDENT_ID, COURSE_ID);

    assert.equal(next.reused, false);
    assert.equal((await stored(stale._id)).status, "failed");
});

test("an expired attempt that was paid at the last second grants access instead of opening a second payment", async () => {
    const payment = await new Payment({
        student: STUDENT_ID,
        course: COURSE_ID,
        amount: PRICE,
        merchant_order_id: "EDUAI-LATE",
        provider_session_id: "session_late",
        expires_at: new Date(Date.now() - 60 * 1000)
    }).save();

    order_response = captured_order(payment);

    await assert.rejects(
        service.create_payment_service(STUDENT_ID, COURSE_ID),
        (error) => error.statusCode === 409 && /active subscription/.test(error.message)
    );

    assert.equal((await stored(payment._id)).status, "succeeded");
    assert.equal(subscriptions().length, 1);
});

test("refuses a purchase when the student already has an active subscription", async () => {
    await new Subscription({ student: STUDENT_ID, course: COURSE_ID, payment: "p", price_paid: PRICE }).save();

    await assert.rejects(
        service.create_payment_service(STUDENT_ID, COURSE_ID),
        (error) => error.statusCode === 409
    );
});

// ------------------------------------------------------------------ webhook

test("a signed SUCCESS webhook confirms the payment, creates one subscription and writes an audit row", async () => {
    const payment = await new_payment();

    const result = await deliver({ payment });

    assert.deepEqual(result, { ignored: false, duplicate: false });

    const saved = await stored(payment._id);
    assert.equal(saved.status, "succeeded");
    assert.equal(saved.provider_transaction_id, "TX-1");
    assert.equal(saved.provider_order_id, "KORDER-1");
    assert.equal(subscriptions().length, 1);
    assert.equal(PaymentWebhookEvent._store().length, 1);
    assert.equal(PaymentWebhookEvent._store()[0].result, "applied");
});

test("a redelivered webhook is a duplicate and never a second subscription", async () => {
    const payment = await new_payment();

    await deliver({ payment });
    const again = await deliver({ payment });

    assert.equal(again.duplicate, true);
    assert.equal(subscriptions().length, 1);
});

test("a late SUCCESS after a FAILURE still grants access (money was taken)", async () => {
    const payment = await new_payment();

    await deliver({ payment, status: "FAILURE", transaction_id: "TX-FAIL", code: "51" });
    assert.equal((await stored(payment._id)).status, "failed");

    const result = await deliver({ payment, status: "SUCCESS", transaction_id: "TX-OK" });

    assert.equal(result.duplicate, false);
    assert.equal((await stored(payment._id)).status, "succeeded");
    assert.equal(subscriptions().length, 1);
});

test("a FAILURE after a SUCCESS never takes access away", async () => {
    const payment = await new_payment();

    await deliver({ payment });
    const result = await deliver({ payment, status: "FAILURE", transaction_id: "TX-2", code: "51" });

    assert.equal(result.duplicate, true);
    assert.equal((await stored(payment._id)).status, "succeeded");
    assert.equal(subscriptions().length, 1);
});

test("a second successful transaction on the same order is flagged for refund review", async () => {
    const payment = await new_payment();

    await deliver({ payment, transaction_id: "TX-1" });
    const second = await deliver({ payment, transaction_id: "TX-2" });

    assert.equal(second.duplicate, true);

    const saved = await stored(payment._id);
    assert.equal(saved.review_required, true);
    assert.match(saved.review_reason, /second_successful_transaction/);
    assert.equal(subscriptions().length, 1);
});

test("paying twice through two different payments flags the duplicate purchase", async () => {
    const first = await new_payment();
    await deliver({ payment: first, transaction_id: "TX-A" });

    const second = await new Payment({
        student: STUDENT_ID,
        course: COURSE_ID,
        amount: PRICE,
        merchant_order_id: "EDUAI-SECOND",
        provider_session_id: "session_second",
        expires_at: new Date(Date.now() + 10 * 60 * 1000)
    }).save();

    await deliver({ payment: second, transaction_id: "TX-B" });

    const saved = await stored(second._id);
    assert.equal(saved.status, "succeeded");
    assert.equal(saved.review_required, true);
    assert.equal(subscriptions().length, 1);
});

test("an amount mismatch is rejected, kept pending and flagged", async () => {
    const payment = await new_payment();

    await assert.rejects(
        deliver({ payment, amount: 1 }),
        (error) => error.statusCode === 409
    );

    const saved = await stored(payment._id);
    assert.equal(saved.status, "pending");
    assert.equal(saved.review_required, true);
    assert.equal(subscriptions().length, 0);
    assert.equal(PaymentWebhookEvent._store()[0].result, "mismatch");
});

test("a currency mismatch is rejected", async () => {
    const payment = await new_payment();

    await assert.rejects(deliver({ payment, currency: "USD" }), (error) => error.statusCode === 409);
    assert.equal((await stored(payment._id)).status, "pending");
});

test("SUCCESS with the intermediate APPROVED code does not grant access", async () => {
    const payment = await new_payment();

    await assert.rejects(deliver({ payment, code: "APPROVED" }), (error) => error.statusCode === 409);

    assert.equal((await stored(payment._id)).status, "pending");
    assert.equal(subscriptions().length, 0);
});

test("a signed event for an unknown order is rejected and audited", async () => {
    await assert.rejects(
        deliver({ payment: { amount: PRICE, merchant_order_id: "UNKNOWN-ORDER" } }),
        (error) => error.statusCode === 409
    );

    assert.equal(PaymentWebhookEvent._store()[0].result, "rejected");
});

test("a bad signature is rejected with 401 and changes nothing", async () => {
    const payment = await new_payment();
    const { body } = webhook({ payment });

    await assert.rejects(
        service.process_kashier_webhook_service(body, "0".repeat(64)),
        (error) => error.statusCode === 401
    );

    assert.equal((await stored(payment._id)).status, "pending");
});

test("an event whose status is not covered by the signature is rejected", async () => {
    const payment = await new_payment();
    const { body } = webhook({ payment });
    const signature = sign(body.data);

    body.data.signatureKeys = body.data.signatureKeys.filter((key) => key !== "status");

    await assert.rejects(
        service.process_kashier_webhook_service(body, signature),
        (error) => error.statusCode === 401
    );
});

test("PENDING and unrelated events are acknowledged without changing the payment", async () => {
    const payment = await new_payment();

    const pending = await deliver({ payment, status: "PENDING", transaction_id: "TX-P" });
    const capture = await deliver({ event: "capture", payment, transaction_id: "TX-C" });

    assert.equal(pending.ignored, true);
    assert.equal(capture.ignored, true);
    assert.equal((await stored(payment._id)).status, "pending");
});

// ------------------------------------------------------------------ refunds

test("a full refund marks the payment refunded and revokes the subscription it created", async () => {
    const payment = await new_payment();
    await deliver({ payment });

    const result = await deliver({ event: "refund", payment, transaction_id: "RF-1" });

    assert.equal(result.duplicate, false);

    const saved = await stored(payment._id);
    assert.equal(saved.status, "refunded");
    assert.equal(saved.refunded_amount, PRICE);
    assert.equal(subscriptions()[0].status, "revoked");
});

test("a redelivered refund is idempotent", async () => {
    const payment = await new_payment();
    await deliver({ payment });
    await deliver({ event: "refund", payment, transaction_id: "RF-1" });

    const again = await deliver({ event: "refund", payment, transaction_id: "RF-1" });

    assert.equal(again.duplicate, true);
    assert.equal((await stored(payment._id)).refunded_amount, PRICE);
});

test("a partial refund keeps access but asks a human to decide", async () => {
    const payment = await new_payment();
    await deliver({ payment });

    await deliver({ event: "partial_refund", payment, transaction_id: "RF-P", amount: 100 });

    const saved = await stored(payment._id);
    assert.equal(saved.status, "succeeded");
    assert.equal(saved.refunded_amount, 100);
    assert.equal(saved.review_required, true);
    assert.equal(subscriptions()[0].status, "active");
});

test("partial refunds that add up to the full price end in a full refund", async () => {
    const payment = await new_payment();
    await deliver({ payment });

    await deliver({ event: "partial_refund", payment, transaction_id: "RF-1", amount: 100 });
    await deliver({ event: "partial_refund", payment, transaction_id: "RF-2", amount: 250 });

    assert.equal((await stored(payment._id)).status, "refunded");
    assert.equal(subscriptions()[0].status, "revoked");
});

test("a refund larger than the payment is rejected", async () => {
    const payment = await new_payment();
    await deliver({ payment });

    await assert.rejects(
        deliver({ event: "refund", payment, transaction_id: "RF-X", amount: PRICE + 1 }),
        (error) => error.statusCode === 409
    );

    assert.equal((await stored(payment._id)).status, "succeeded");
});

test("a SUCCESS event that arrives after the refund cannot resurrect access", async () => {
    const payment = await new_payment();

    await deliver({ event: "refund", payment, transaction_id: "RF-EARLY" });
    await deliver({ payment, transaction_id: "TX-LATE" });

    assert.equal((await stored(payment._id)).status, "refunded");
    assert.equal(subscriptions().length, 0);
});

test("buying again after a refund re-activates the revoked subscription", async () => {
    const first = await new_payment();
    await deliver({ payment: first });
    await deliver({ event: "refund", payment: first, transaction_id: "RF-1" });
    assert.equal(subscriptions()[0].status, "revoked");

    const second = await new_payment();
    assert.notEqual(second._id, first._id);

    await deliver({ payment: second, transaction_id: "TX-NEW" });

    assert.equal(subscriptions().length, 1);
    assert.equal(subscriptions()[0].status, "active");
    assert.equal(String(subscriptions()[0].payment), String(second._id));
});

test("refunding a duplicate purchase does not revoke the original access", async () => {
    const first = await new_payment();
    await deliver({ payment: first, transaction_id: "TX-A" });

    const second = await new Payment({
        student: STUDENT_ID,
        course: COURSE_ID,
        amount: PRICE,
        merchant_order_id: "EDUAI-DUP",
        provider_session_id: "session_dup",
        expires_at: new Date(Date.now() + 10 * 60 * 1000)
    }).save();

    await deliver({ payment: second, transaction_id: "TX-B" });
    await deliver({ event: "refund", payment: second, transaction_id: "RF-DUP" });

    assert.equal((await stored(second._id)).status, "refunded");
    assert.equal(subscriptions()[0].status, "active");
});

// ------------------------------------------------------------ reconciliation

function captured_order(payment, overrides = {}) {
    return {
        status: "SUCCESS",
        data: [{
            merchantOrderId: payment.merchant_order_id,
            merchantId: "MID-1-1",
            status: "CAPTURED",
            order: { amount: payment.amount, currency: "EGP" },
            totalCapturedAmount: payment.amount,
            totalRefundedAmount: 0,
            transactions: [{
                operation: "pay",
                status: "SUCCESS",
                reconcilation: "OK",
                amount: payment.amount,
                currency: "EGP",
                transactionId: "TX-RECON",
                transactionResponseCode: "00",
                method: "card"
            }],
            ...overrides
        }]
    };
}

test("reconciliation confirms a captured order whose webhook never arrived", async () => {
    const payment = await new_payment();
    order_response = captured_order(payment);

    const result = await service.reconcile_my_payment_service(STUDENT_ID, payment._id);

    assert.equal(result.reconciliation_status, "confirmed");
    assert.equal(result.status, "succeeded");
    assert.equal(subscriptions().length, 1);
});

test("reconciliation reports not_found when the student never paid", async () => {
    const payment = await new_payment();

    const result = await service.reconcile_my_payment_service(STUDENT_ID, payment._id);

    assert.equal(result.reconciliation_status, "not_found");
    assert.equal(result.status, "pending");
});

test("reconciliation flags an amount mismatch for manual review and grants nothing", async () => {
    const payment = await new_payment();
    order_response = captured_order(payment, { order: { amount: 1, currency: "EGP" } });

    const result = await service.reconcile_my_payment_service(STUDENT_ID, payment._id);

    assert.equal(result.reconciliation_status, "manual_review");
    assert.equal((await stored(payment._id)).review_required, true);
    assert.equal(subscriptions().length, 0);
});

test("a student cannot reconcile another student's payment", async () => {
    const payment = await new_payment();

    await assert.rejects(
        service.reconcile_my_payment_service("someone_else", payment._id),
        (error) => error.statusCode === 404
    );
});

test("reconciliation and a late webhook do not double-activate", async () => {
    const payment = await new_payment();
    order_response = captured_order(payment);

    await service.reconcile_my_payment_service(STUDENT_ID, payment._id);
    const late = await deliver({ payment, transaction_id: "TX-RECON" });

    assert.equal(late.duplicate, true);
    assert.equal(subscriptions().length, 1);
});

// --------------------------------------------------------------------- sweep

test("the sweeper recovers paid orders and expires abandoned ones", async () => {
    const paid = await new Payment({
        student: STUDENT_ID,
        course: COURSE_ID,
        amount: PRICE,
        merchant_order_id: "EDUAI-SWEEP-PAID",
        provider_session_id: "session_sw1",
        expires_at: new Date(Date.now() - 30 * 60 * 1000),
        createdAt: new Date(Date.now() - 60 * 60 * 1000)
    }).save();

    order_response = captured_order(paid);

    const summary_paid = await service.sweep_pending_payments_service();

    assert.equal(summary_paid.confirmed, 1);
    assert.equal((await stored(paid._id)).status, "succeeded");

    await reset_database();
    order_response = null;

    const abandoned = await new Payment({
        student: STUDENT_ID,
        course: COURSE_ID,
        amount: PRICE,
        merchant_order_id: "EDUAI-SWEEP-NOPE",
        provider_session_id: "session_sw2",
        expires_at: new Date(Date.now() - 30 * 60 * 1000),
        createdAt: new Date(Date.now() - 60 * 60 * 1000)
    }).save();

    const summary_abandoned = await service.sweep_pending_payments_service();

    assert.equal(summary_abandoned.expired, 1);
    assert.equal((await stored(abandoned._id)).status, "expired");
});

// ------------------------------------------------- round 2: extra scenarios

test("a FAILURE with an unknown-outcome code keeps the payment pending and does not block the final result", async () => {
    const payment = await new_payment();

    const unknown = await deliver({
        payment,
        status: "FAILURE",
        code: "k_timeout",
        transaction_id: "TX-TIMEOUT"
    });

    assert.equal(unknown.ignored, true);
    assert.equal((await stored(payment._id)).status, "pending");

    // Kashier later reports the real outcome of the very same transaction.
    const final = await deliver({ payment, status: "SUCCESS", transaction_id: "TX-TIMEOUT" });

    assert.equal(final.duplicate, false);
    assert.equal((await stored(payment._id)).status, "succeeded");
    assert.equal(subscriptions().length, 1);
});

test("a real decline is still recorded as failed", async () => {
    const payment = await new_payment();

    await deliver({ payment, status: "FAILURE", code: "DECLINED", transaction_id: "TX-DECLINED" });

    assert.equal((await stored(payment._id)).status, "failed");
});

test("a pending attempt with a stale price is closed and the student gets a new one at the current price", async () => {
    const stale = await new Payment({
        student: STUDENT_ID,
        course: COURSE_ID,
        amount: PRICE - 50,
        merchant_order_id: "EDUAI-STALE-PRICE",
        provider_session_id: "session_stale",
        checkout_url: "https://payments.kashier.io/session/session_stale?mode=test",
        expires_at: new Date(Date.now() + 20 * 60 * 1000)
    }).save();

    const result = await service.create_payment_service(STUDENT_ID, COURSE_ID);

    assert.equal(result.reused, false);
    assert.equal(result.amount, PRICE);
    assert.equal((await stored(stale._id)).status, "expired");
});

test("an expired attempt with no Kashier order is closed even when the session endpoint is broken", async () => {
    const payment = await new Payment({
        student: STUDENT_ID,
        course: COURSE_ID,
        amount: PRICE,
        merchant_order_id: "EDUAI-EXPIRED-BROKEN-SESSION",
        provider_session_id: "session_broken",
        expires_at: new Date(Date.now() - 60 * 1000)
    }).save();

    const original_fetch = global.fetch;

    global.fetch = async (url, options) => {
        if (url.includes("/v3/payment/sessions/")) {
            return { ok: false, status: 500, text: async () => "{}" };
        }

        return original_fetch(url, options);
    };

    try {
        const result = await service.create_payment_service(STUDENT_ID, COURSE_ID);

        assert.equal(result.reused, false);
        assert.equal((await stored(payment._id)).status, "expired");
    } finally {
        global.fetch = original_fetch;
    }
});

test("a student who polls the status check too fast does not hammer Kashier", async () => {
    const payment = await new_payment();
    const original_fetch = global.fetch;
    let order_calls = 0;

    global.fetch = async (url, options) => {
        if (url.includes("/v3/payment/orders")) order_calls += 1;
        return original_fetch(url, options);
    };

    try {
        const first = await service.reconcile_my_payment_service(STUDENT_ID, payment._id);
        const second = await service.reconcile_my_payment_service(STUDENT_ID, payment._id);

        assert.equal(first.reconciliation_status, "not_found");
        assert.equal(second.reconciliation_status, "recently_checked");
        assert.equal(order_calls, 1);
    } finally {
        global.fetch = original_fetch;
    }
});

test("a refund whose webhook was lost is detected from the order and access is revoked", async () => {
    const payment = await new_payment();
    await deliver({ payment });

    order_response = captured_order(payment, { totalRefundedAmount: PRICE });

    const first = await service.reconcile_succeeded_payment_refund(await stored(payment._id));

    assert.equal(first.refund_status, "full_refund_applied");

    const saved = await stored(payment._id);

    assert.equal(saved.status, "refunded");
    assert.equal(saved.refunded_amount, PRICE);
    assert.equal(subscriptions()[0].status, "revoked");

    // A second sweep has nothing left to do.
    const second = await service.reconcile_succeeded_payment_refund(saved);

    assert.equal(second.refund_status, "not_applicable");

    // The real refund webhook arriving afterwards must not throw or re-grant.
    await deliver({ event: "refund", payment, transaction_id: "RF-LATE" });

    assert.equal((await stored(payment._id)).status, "refunded");
    assert.equal(subscriptions()[0].status, "revoked");
});

test("a partial refund found by the sweeper is only flagged and is not counted twice with its webhook", async () => {
    const payment = await new_payment();
    await deliver({ payment });

    order_response = captured_order(payment, { totalRefundedAmount: 100 });

    const result = await service.reconcile_succeeded_payment_refund(await stored(payment._id));

    assert.equal(result.refund_status, "partial_refund_flagged");

    let saved = await stored(payment._id);

    assert.equal(saved.status, "succeeded");
    assert.equal(saved.refunded_amount || 0, 0);
    assert.equal(saved.review_required, true);
    assert.equal(subscriptions()[0].status, "active");

    // The real partial-refund webhook then applies the amount exactly once.
    await deliver({ event: "partial_refund", payment, transaction_id: "RF-PART", amount: 100 });

    saved = await stored(payment._id);

    assert.equal(saved.refunded_amount, 100);
    assert.equal(saved.status, "succeeded");
});

test("a refund amount larger than the payment is flagged and never applied", async () => {
    const payment = await new_payment();
    await deliver({ payment });

    order_response = captured_order(payment, { totalRefundedAmount: PRICE + 10 });

    const result = await service.reconcile_succeeded_payment_refund(await stored(payment._id));

    assert.equal(result.refund_status, "manual_review");
    assert.equal((await stored(payment._id)).status, "succeeded");
    assert.equal(subscriptions()[0].status, "active");
});

test("the sweeper revokes access for refunded orders whose webhook was lost", async () => {
    const payment = await new_payment();
    await deliver({ payment });

    order_response = captured_order(payment, { totalRefundedAmount: PRICE });

    const summary = await service.sweep_pending_payments_service();

    assert.equal(summary.refunds_revoked, 1);
    assert.equal((await stored(payment._id)).status, "refunded");
    assert.equal(subscriptions()[0].status, "revoked");
});

test("the sweeper gives a failed attempt one more look and confirms a late payment", async () => {
    const failed = await new Payment({
        student: STUDENT_ID,
        course: COURSE_ID,
        amount: PRICE,
        status: "failed",
        merchant_order_id: "EDUAI-FAILED-BUT-PAID",
        provider_session_id: "session_fp",
        expires_at: new Date(Date.now() - 30 * 60 * 1000),
        createdAt: new Date(Date.now() - 60 * 60 * 1000)
    }).save();

    order_response = captured_order(failed);

    const summary = await service.sweep_pending_payments_service();

    assert.equal(summary.confirmed, 1);
    assert.equal((await stored(failed._id)).status, "succeeded");
    assert.equal(subscriptions().length, 1);
});

// -------------------------------------------------------------- concurrency

test("two simultaneous checkout requests (double click) end up with one payment and the same link", async () => {
    const [a, b] = await Promise.all([
        service.create_payment_service(STUDENT_ID, COURSE_ID),
        service.create_payment_service(STUDENT_ID, COURSE_ID)
    ]);

    assert.equal(Payment._store().length, 1);
    assert.equal(a.checkout_url, b.checkout_url);
    assert.notEqual(a.reused, b.reused);
});

test("a webhook and a reconciliation racing each other create exactly one subscription", async () => {
    const payment = await new_payment();
    order_response = captured_order(payment);

    await Promise.all([
        deliver({ payment, transaction_id: "TX-RECON" }),
        service.reconcile_my_payment_service(STUDENT_ID, payment._id)
    ]);

    assert.equal(subscriptions().length, 1);
    assert.equal((await stored(payment._id)).status, "succeeded");
});

// ------------------------------------------------- round 3: extra scenarios

test("refunding the payment that owns the access keeps it when another paid attempt exists", async () => {
    const first = await new_payment();
    await deliver({ payment: first, transaction_id: "TX-A3" });

    const second = await new Payment({
        student: STUDENT_ID,
        course: COURSE_ID,
        amount: PRICE,
        merchant_order_id: "EDUAI-DUP-3",
        provider_session_id: "session_dup3",
        expires_at: new Date(Date.now() + 10 * 60 * 1000)
    }).save();

    await deliver({ payment: second, transaction_id: "TX-B3" });

    // The student asks for the FIRST payment back; the second one still paid.
    await deliver({ event: "refund", payment: first, transaction_id: "RF-A3" });

    assert.equal((await stored(first._id)).status, "refunded");
    assert.equal(subscriptions().length, 1);
    assert.equal(subscriptions()[0].status, "active");
    assert.equal(String(subscriptions()[0].payment), String(second._id));
});

test("a successful payment closes the student's other open attempt for the same course", async () => {
    const paid = await new_payment();

    // Simulate the student having opened a second attempt afterwards.
    await Payment.updateOne({ _id: paid._id }, { $set: { status: "expired" } });
    const other = await new_payment();

    assert.notEqual(String(other._id), String(paid._id));

    await deliver({ payment: paid, transaction_id: "TX-LATE3" });

    assert.equal((await stored(paid._id)).status, "succeeded");
    assert.equal((await stored(other._id)).status, "expired");
});

test("an access granted between the first check and the insert stops a second checkout", async () => {
    // Emulate the race: the subscription appears right after the first
    // subscription lookup, before the Kashier session is opened.
    const original_findOne = Subscription.findOne;
    let calls = 0;

    Subscription.findOne = function patched(filter) {
        calls += 1;

        if (calls === 2) {
            Subscription._store().push({
                _id: "sub_race",
                student: STUDENT_ID,
                course: COURSE_ID,
                payment: "pay_x",
                price_paid: PRICE,
                status: "active"
            });
        }

        return original_findOne.call(this, filter);
    };

    try {
        await assert.rejects(
            service.create_payment_service(STUDENT_ID, COURSE_ID),
            (error) => error.statusCode === 409
        );
    } finally {
        Subscription.findOne = original_findOne;
    }

    assert.equal(Payment._store().filter((p) => p.status === "pending").length, 0);
});

test("the sweeper closes pending attempts that never got a Kashier session without calling Kashier", async () => {
    const stuck = await new Payment({
        student: STUDENT_ID,
        course: COURSE_ID,
        amount: PRICE,
        merchant_order_id: "EDUAI-NO-SESSION",
        expires_at: new Date(Date.now() + 10 * 60 * 1000),
        createdAt: new Date(Date.now() - 10 * 60 * 1000)
    }).save();

    const summary = await service.sweep_pending_payments_service();

    assert.equal(summary.abandoned_closed, 1);
    assert.equal((await stored(stuck._id)).status, "failed");
});

test("the sweeper backs off on old abandoned attempts instead of asking Kashier every run", async () => {
    const old_attempt = await new Payment({
        student: STUDENT_ID,
        course: COURSE_ID,
        amount: PRICE,
        status: "expired",
        merchant_order_id: "EDUAI-OLD-ABANDONED",
        provider_session_id: "session_old",
        expires_at: new Date(Date.now() - 3 * 24 * 60 * 60 * 1000),
        createdAt: new Date(Date.now() - 3 * 24 * 60 * 60 * 1000),
        // Looked at 2 hours ago: a 3-day-old attempt is only rechecked daily.
        last_reconciled_at: new Date(Date.now() - 2 * 60 * 60 * 1000)
    }).save();

    const summary = await service.sweep_pending_payments_service();

    assert.equal(summary.checked, 0);
    assert.equal((await stored(old_attempt._id)).status, "expired");
});

test("a Kashier outage during the sweep does not make one row block the rest of the queue", async () => {
    const payment = await new Payment({
        student: STUDENT_ID,
        course: COURSE_ID,
        amount: PRICE,
        merchant_order_id: "EDUAI-OUTAGE",
        provider_session_id: "session_outage",
        expires_at: new Date(Date.now() - 30 * 60 * 1000),
        createdAt: new Date(Date.now() - 60 * 60 * 1000)
    }).save();

    const original_fetch = global.fetch;
    global.fetch = async () => ({ ok: false, status: 503, text: async () => "{}" });

    try {
        const summary = await service.sweep_pending_payments_service();
        assert.equal(summary.errors, 1);
    } finally {
        global.fetch = original_fetch;
    }

    // It was marked as looked at, so the next run moves on to other rows.
    assert.ok((await stored(payment._id)).last_reconciled_at);

    const again = await service.sweep_pending_payments_service();
    assert.equal(again.checked, 0);
});

// ------------------------------------------------------------ admin review

test("the admin review queue lists flagged payments and resolving one clears the flag", async () => {
    const payment = await new_payment();
    await deliver({ payment, transaction_id: "TX-REV" });
    await deliver({ payment, transaction_id: "TX-REV-2" }); // second charge -> flagged

    assert.equal((await stored(payment._id)).review_required, true);

    const queue = await service.list_review_payments_service(1, 10);

    assert.equal(queue.pagination.total_payments, 1);
    assert.equal(queue.payments[0].review_required, true);
    assert.match(queue.payments[0].review_reason, /second_successful_transaction/);

    const resolved = await service.resolve_payment_review_service(
        "admin_1",
        payment._id,
        "Refunded the second charge from the Kashier dashboard"
    );

    assert.equal(resolved.review_required, false);
    assert.ok(resolved.review_resolved_at);
    assert.equal((await service.list_review_payments_service(1, 10)).pagination.total_payments, 0);

    await assert.rejects(
        service.resolve_payment_review_service("admin_1", payment._id, null),
        (error) => error.statusCode === 404
    );
});

test("an admin can force a reconciliation without the student cooldown", async () => {
    const payment = await new_payment();
    order_response = captured_order(payment);

    const first = await service.admin_reconcile_payment_service(payment._id);
    assert.equal(first.status, "succeeded");

    await assert.rejects(
        service.admin_reconcile_payment_service("pay_does_not_exist"),
        (error) => error.statusCode === 404
    );
});

test("an order that Kashier reports as REVERSED revokes access even without a refunded amount", async () => {
    const payment = await new_payment();
    await deliver({ payment, transaction_id: "TX-REV-ORDER" });

    order_response = captured_order(payment, { status: "REVERSED", totalRefundedAmount: 0 });

    const result = await service.reconcile_succeeded_payment_refund(await stored(payment._id));

    assert.equal(result.refund_status, "full_refund_applied");
    assert.equal((await stored(payment._id)).status, "refunded");
    assert.equal(subscriptions()[0].status, "revoked");
});

// ------------------------------------------------------ round 4: resilience

async function stale_expired_payment(suffix, minutes_old = 60) {
    return new Payment({
        student: STUDENT_ID,
        course: COURSE_ID,
        amount: PRICE,
        status: "expired",
        merchant_order_id: `EDUAI-R4-${suffix}`,
        provider_session_id: `session_r4_${suffix}`,
        expires_at: new Date(Date.now() - 30 * 60 * 1000),
        createdAt: new Date(Date.now() - minutes_old * 60 * 1000)
    }).save();
}

test("the sweeper stops early when Kashier is down instead of waiting on every remaining row", async () => {
    for (let i = 0; i < 6; i += 1) {
        await stale_expired_payment(`down${i}`);
    }

    const original_fetch = global.fetch;
    let calls = 0;
    global.fetch = async () => {
        calls += 1;
        return { ok: false, status: 503, headers: { get: () => "0" }, text: async () => "{}" };
    };

    try {
        const summary = await service.sweep_pending_payments_service({
            max_consecutive_provider_errors: 2
        });

        assert.equal(summary.stopped_reason, "provider_unavailable");
        assert.equal(summary.errors, 2);
        assert.equal(summary.checked, 2);
        // 2 rows x (1 try + 1 retry): the other 4 rows were never contacted.
        assert.equal(calls, 4);
    } finally {
        global.fetch = original_fetch;
    }

    // The 4 rows that were not reached are still due, so the next run (after
    // Kashier recovers) handles them.
    const untouched = Payment._store().filter((p) => p.last_reconciled_at === null);
    assert.equal(untouched.length, 4);
});

test("an unreadable Kashier answer is a bad response, not an outage, so it does not trip the breaker", async () => {
    for (let i = 0; i < 4; i += 1) {
        await stale_expired_payment(`bad${i}`);
    }

    const original_fetch = global.fetch;
    // Kashier is reachable (HTTP 200) but the body is not JSON.
    global.fetch = async () => ({ ok: true, status: 200, text: async () => "not json" });

    try {
        const summary = await service.sweep_pending_payments_service({
            max_consecutive_provider_errors: 2
        });

        assert.equal(summary.stopped_reason, null);
        assert.equal(summary.checked, 4);
        assert.equal(summary.errors, 4);
    } finally {
        global.fetch = original_fetch;
    }
});

test("the sweeper respects its time budget and leaves the rest for the next run", async () => {
    await stale_expired_payment("budget1");
    await stale_expired_payment("budget2");

    const summary = await service.sweep_pending_payments_service({ max_runtime_ms: 0 });

    assert.equal(summary.stopped_reason, "time_budget");
    assert.equal(summary.checked, 0);
    assert.equal(Payment._store().filter((p) => p.last_reconciled_at === null).length, 2);
});

test("a healthy sweep reports no stop reason", async () => {
    const summary = await service.sweep_pending_payments_service();

    assert.equal(summary.stopped_reason, null);
});

test("rejected Kashier credentials fail fast without retrying and are flagged as a provider problem", async () => {
    const created = await new_payment();

    const original_fetch = global.fetch;
    const original_error = console.error;
    const logged = [];
    let calls = 0;
    global.fetch = async () => {
        calls += 1;
        return { ok: false, status: 403, headers: { get: () => null }, text: async () => JSON.stringify({ message: "IP not allowed" }) };
    };
    console.error = (...args) => logged.push(args);

    try {
        await assert.rejects(
            () => service.reconcile_my_payment_service(STUDENT_ID, created._id),
            (error) => error.statusCode === 502 && error.provider_unavailable === true
        );
    } finally {
        global.fetch = original_fetch;
        console.error = original_error;
    }

    // The orders lookup normally gets one retry; a 403 must not.
    assert.equal(calls, 1);
    assert.ok(
        logged.some(([label]) => label === "[KASHIER AUTH ERROR]"),
        "an operator must see a distinct, searchable auth/allow-list message"
    );
});

test("Kashier rate limiting is retried once, then reported as 503 (busy), not a generic 502", async () => {
    const created = await new_payment();

    const original_fetch = global.fetch;
    const original_error = console.error;
    let calls = 0;
    global.fetch = async () => {
        calls += 1;
        return { ok: false, status: 429, headers: { get: () => "0" }, text: async () => "{}" };
    };
    console.error = () => {};

    try {
        await assert.rejects(
            () => service.reconcile_my_payment_service(STUDENT_ID, created._id),
            (error) => error.statusCode === 503 && error.provider_unavailable === true
        );
    } finally {
        global.fetch = original_fetch;
        console.error = original_error;
    }

    assert.equal(calls, 2);
});

test("Kashier requests never follow redirects (the Secret Key must not travel to another host)", async () => {
    const original_fetch = global.fetch;
    const seen = [];
    global.fetch = async (url, options) => {
        seen.push(options);
        return original_fetch(url, options);
    };

    try {
        await service.create_payment_service(STUDENT_ID, COURSE_ID);
    } finally {
        global.fetch = original_fetch;
    }

    assert.ok(seen.length >= 1);
    assert.ok(seen.every((options) => options.redirect === "error"));
});

test("payment transactions ask for snapshot reads and majority-acknowledged writes", async () => {
    const payment = await new_payment();
    const original_start_session = mongoose.startSession;
    const seen = [];

    mongoose.startSession = async () => {
        const session = await original_start_session();
        const original_with_transaction = session.withTransaction.bind(session);
        session.withTransaction = (callback, options) => {
            seen.push(options);
            return original_with_transaction(callback);
        };
        return session;
    };

    try {
        await deliver({ payment, transaction_id: "TX-TXN-OPTS" });
    } finally {
        mongoose.startSession = original_start_session;
    }

    assert.equal(seen.length, 1);
    assert.deepEqual(seen[0].writeConcern, { w: "majority" });
    assert.deepEqual(seen[0].readConcern, { level: "snapshot" });
    assert.equal(seen[0].readPreference, "primary");
    assert.ok(seen[0].maxCommitTimeMS > 0);
});

test("a signed event the rules refuse (409) is flagged and audited, not dropped without a trace", async () => {
    // TX-SHARED legitimately belongs to the first payment...
    const first = await new_payment();
    await deliver({ payment: first, transaction_id: "TX-SHARED" });

    // ...and Kashier now reports the same transaction id for another order.
    const other = await new Payment({
        student: "stu_other",
        course: "course_other",
        amount: PRICE,
        merchant_order_id: "EDUAI-R4-OTHER",
        provider_session_id: "session_r4_other",
        expires_at: new Date(Date.now() + 20 * 60 * 1000)
    }).save();

    const original_error = console.error;
    console.error = () => {};

    try {
        await assert.rejects(
            () => deliver({ payment: other, transaction_id: "TX-SHARED" }),
            (error) => error.statusCode === 409
        );
    } finally {
        console.error = original_error;
    }

    const flagged = await stored(other._id);
    assert.equal(flagged.review_required, true);
    assert.match(flagged.review_reason, /^webhook_not_applied:TX-SHARED:/);
    assert.equal(flagged.status, "pending", "the refusal must not change the payment itself");

    const trace = PaymentWebhookEvent._store().find(
        (row) => row.event === "pay:not_applied" && row.transaction_id === "TX-SHARED"
    );
    assert.ok(trace, "the refusal is in the audit trail");
    assert.equal(trace.result, "rejected");
});

test("the refusal trace never blocks a valid delivery of the same transaction later", async () => {
    const payment = await new_payment();

    // Pre-existing "not applied" row for this exact transaction + status.
    await PaymentWebhookEvent.create({
        event: "pay:not_applied",
        status: "SUCCESS",
        transaction_id: "TX-LATER",
        merchant_order_id: payment.merchant_order_id,
        result: "rejected"
    });

    const result = await deliver({ payment, transaction_id: "TX-LATER" });

    assert.equal(result.duplicate, false);
    assert.equal((await stored(payment._id)).status, "succeeded");
});

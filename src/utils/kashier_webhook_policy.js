// Pure decision helpers for Kashier webhooks (no database, no network).
// Kept separate so every rule can be unit-tested.

const { to_minor_units } = require("./kashier_order_reconciliation");
const {
    is_kashier_indeterminate_response_code
} = require("./kashier_response_codes");

const PAYMENT_EVENT = "pay";

// Events that move money back to the student.
const REVERSAL_EVENTS = new Set([
    "refund",
    "partial_refund",
    "void",
    "reversal"
]);

const BASE_REQUIRED_FIELDS = [
    "amount",
    "currency",
    "merchantOrderId",
    "status",
    "transactionId"
];

function normalize_event(event) {
    return String(event || "").trim().toLowerCase();
}

// Fields that MUST be listed in signatureKeys (and therefore be signed)
// before the service is allowed to act on the event.
function get_required_signed_fields(event) {
    if (event === PAYMENT_EVENT) {
        return [...BASE_REQUIRED_FIELDS, "transactionResponseCode"];
    }

    if (REVERSAL_EVENTS.has(event)) {
        return [...BASE_REQUIRED_FIELDS];
    }

    return [];
}

// Returns { action, reason }.
// action: payment_success | payment_failure | reversal_success | ignore
//
// A FAILURE that carries an "unknown outcome" code (k_timeout, LOCK_FAILURE,
// SUBMITTED...) is not a decline. It is ignored so the payment stays pending
// and the order reconciliation (student check or sweeper) decides.
function classify_webhook(event, status, response_code) {
    const normalized_status = String(status || "").toUpperCase();

    if (event === PAYMENT_EVENT) {
        if (normalized_status === "SUCCESS") {
            return { action: "payment_success", reason: null };
        }

        if (normalized_status === "FAILURE") {
            if (is_kashier_indeterminate_response_code(response_code)) {
                return { action: "ignore", reason: "indeterminate_failure_code" };
            }

            return { action: "payment_failure", reason: null };
        }

        if (normalized_status === "PENDING") {
            return { action: "ignore", reason: "pending_status" };
        }

        return { action: "ignore", reason: "unsupported_status" };
    }

    if (REVERSAL_EVENTS.has(event)) {
        if (normalized_status === "SUCCESS") {
            return { action: "reversal_success", reason: null };
        }

        // A failed or pending refund moved no money back.
        return { action: "ignore", reason: "reversal_not_successful" };
    }

    return { action: "ignore", reason: "unhandled_event" };
}

// Works in minor units (piasters) to avoid floating point drift.
function compute_refund_state(payment_amount, previous_refunded, refund_amount) {
    const payment_minor = to_minor_units(payment_amount);
    const previous_minor = to_minor_units(previous_refunded || 0);
    const refund_minor = to_minor_units(refund_amount);

    if (
        payment_minor === null ||
        previous_minor === null ||
        refund_minor === null ||
        refund_minor <= 0 ||
        payment_minor <= 0
    ) {
        return null;
    }

    const total_minor = Math.min(previous_minor + refund_minor, payment_minor);

    return {
        refunded_total: total_minor / 100,
        fully_refunded: total_minor >= payment_minor
    };
}

// A reversal may never be larger than the original payment.
function reversal_amount_is_valid(payment_amount, reversal_amount) {
    const payment_minor = to_minor_units(payment_amount);
    const reversal_minor = to_minor_units(reversal_amount);

    return payment_minor !== null &&
        reversal_minor !== null &&
        reversal_minor > 0 &&
        reversal_minor <= payment_minor;
}

module.exports = {
    PAYMENT_EVENT,
    REVERSAL_EVENTS,
    normalize_event,
    get_required_signed_fields,
    classify_webhook,
    compute_refund_state,
    reversal_amount_is_valid
};

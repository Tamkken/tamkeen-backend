const {
    is_kashier_indeterminate_response_code
} = require("./kashier_response_codes");

const APPROVED_RECONCILED_CODES = new Set([
    "0",
    "00",
    "11",
    "16",
    "APPROVED",
    "APPROVED_AUTO",
    "APPROVED_PENDING_SETTLEMENT",
    "k_6"
]);

// Plain decimal text only: no hex ("0x15e"), no exponent ("1e2"), no spaces
// inside, no signs. Anything else is not a money amount.
const DECIMAL_AMOUNT_TEXT = /^\d+(?:\.\d+)?$/;

// Converts a money value to piasters (integer) or returns null when the value
// is not a clean, non-negative amount with at most two decimals.
//
// Only finite numbers and plain decimal strings are accepted. JavaScript's
// Number() would also turn null/""/true/[350]/"0x15e" into amounts, which must
// never be read as money.
function to_minor_units(value) {
    let amount;

    if (typeof value === "number") {
        amount = value;
    } else if (typeof value === "string" && DECIMAL_AMOUNT_TEXT.test(value.trim())) {
        amount = Number(value.trim());
    } else {
        return null;
    }

    if (!Number.isFinite(amount) || amount < 0) {
        return null;
    }

    const exact_minor = amount * 100;
    const minor = Math.round(exact_minor);

    // 350.004 is not a valid EGP amount (less than one piaster). The small
    // tolerance only absorbs binary floating point noise (11179.51 * 100).
    if (!Number.isSafeInteger(minor) || Math.abs(exact_minor - minor) > 1e-4) {
        return null;
    }

    return minor;
}

function amount_matches(actual, expected) {
    const actual_minor = to_minor_units(actual);
    const expected_minor = to_minor_units(expected);

    return actual_minor !== null &&
        expected_minor !== null &&
        actual_minor === expected_minor;
}

// Kashier's `reconcilation` field (one "i") is a verdict about agreement
// between two records, not about the money:
//   OK         reconciled and consistent
//   NA         default, "not yet reconciled" (common right after payment)
//   Failed     reconciliation ran and did not match -> a human must look
//   Not_Exists counterpart record not found yet -> wait and re-check
function get_reconciliation_verdict(transaction) {
    const raw = transaction.reconcilation ?? transaction.reconciliation;
    const normalized = String(raw || "NA").trim().toUpperCase();

    if (normalized === "OK") return "ok";
    if (normalized === "FAILED") return "failed";
    if (normalized === "NOT_EXISTS") return "not_exists";

    return "unreconciled";
}

// The refunded amount Kashier reports for the whole order, in piasters.
// Returns null when the order does not carry a usable number.
function get_order_refunded_minor(order) {
    if (!order || typeof order !== "object") {
        return null;
    }

    if (order.totalRefundedAmount === undefined || order.totalRefundedAmount === null) {
        return 0;
    }

    return to_minor_units(order.totalRefundedAmount);
}

function evaluate_kashier_order_reconciliation(
    order,
    payment,
    expected_merchant_id
) {
    if (!order || typeof order !== "object" || !payment) {
        return { outcome: "pending", reason: "order_not_available", transaction: null };
    }

    if (
        String(order.merchantOrderId || "") !==
        String(payment.merchant_order_id || "")
    ) {
        return { outcome: "mismatch", reason: "merchant_order_id_mismatch", transaction: null };
    }

    if (
        order.merchantId &&
        expected_merchant_id &&
        String(order.merchantId) !== String(expected_merchant_id)
    ) {
        return { outcome: "mismatch", reason: "merchant_id_mismatch", transaction: null };
    }

    const order_amount = order.order && order.order.amount;
    const order_currency = order.order && order.order.currency;

    if (
        !amount_matches(order_amount, payment.amount) ||
        String(order_currency || "") !== String(payment.currency || "")
    ) {
        return { outcome: "mismatch", reason: "order_amount_or_currency_mismatch", transaction: null };
    }

    const order_status = String(order.status || "").toUpperCase();
    const transactions = Array.isArray(order.transactions)
        ? order.transactions
        : [];

    const pay_transactions = transactions.filter((transaction) =>
        String(transaction.operation || "").toLowerCase() === "pay"
    );

    if (order_status === "CAPTURED") {
        if (
            order.totalCapturedAmount !== undefined &&
            !amount_matches(order.totalCapturedAmount, payment.amount)
        ) {
            return { outcome: "mismatch", reason: "captured_amount_mismatch", transaction: null };
        }

        if (Number(order.totalRefundedAmount || 0) > 0) {
            return { outcome: "pending", reason: "refund_requires_manual_review", transaction: null };
        }

        const matching_success_transactions = pay_transactions.filter((transaction) => {
            const transaction_status = String(transaction.status || "").toUpperCase();
            const response_code = String(
                transaction.transactionResponseCode || ""
            ).trim();

            return transaction_status === "SUCCESS" &&
                amount_matches(transaction.amount, payment.amount) &&
                String(transaction.currency || "") === String(payment.currency || "") &&
                typeof transaction.transactionId === "string" &&
                transaction.transactionId.length > 0 &&
                APPROVED_RECONCILED_CODES.has(response_code);
        });

        // The orders API is called with our Secret Key over TLS, so it is
        // authoritative. `NA` only means Kashier has not finished its own
        // bookkeeping; requiring `OK` would leave a really paid student
        // waiting whenever the webhook was lost.
        const confirmed_payment = matching_success_transactions.find(
            (transaction) => {
                const verdict = get_reconciliation_verdict(transaction);
                return verdict === "ok" || verdict === "unreconciled";
            }
        );

        if (
            !confirmed_payment &&
            matching_success_transactions.some(
                (transaction) => get_reconciliation_verdict(transaction) === "failed"
            )
        ) {
            return {
                outcome: "mismatch",
                reason: "pay_transaction_reconciliation_failed",
                transaction: null
            };
        }

        if (!confirmed_payment) {
            return { outcome: "pending", reason: "captured_order_without_confirmed_pay_transaction", transaction: null };
        }

        return {
            outcome: "succeeded",
            reason: "provider_order_captured_and_pay_reconciled",
            transaction: confirmed_payment
        };
    }

    const terminal_failure_order_statuses = new Set([
        "FAILED",
        "REJECTED",
        "CANCELLED",
        "EXPIRED"
    ]);

    if (terminal_failure_order_statuses.has(order_status)) {
        const confirmed_failure = pay_transactions.find((transaction) => {
            const transaction_status = String(transaction.status || "").toUpperCase();
            const verdict = get_reconciliation_verdict(transaction);
            const response_code = String(
                transaction.transactionResponseCode || ""
            ).trim();

            return transaction_status === "FAILURE" &&
                (verdict === "ok" || verdict === "unreconciled") &&
                !APPROVED_RECONCILED_CODES.has(response_code) &&
                // An unknown outcome (k_timeout...) is never a decline.
                !is_kashier_indeterminate_response_code(response_code) &&
                amount_matches(transaction.amount, payment.amount) &&
                String(transaction.currency || "") === String(payment.currency || "") &&
                typeof transaction.transactionId === "string" &&
                transaction.transactionId.length > 0;
        });

        if (confirmed_failure) {
            return {
                outcome: "failed",
                reason: "provider_failure_reconciled",
                transaction: confirmed_failure
            };
        }
    }

    return {
        outcome: "pending",
        reason: "provider_order_not_final",
        transaction: null
    };
}

module.exports = {
    to_minor_units,
    amount_matches,
    get_reconciliation_verdict,
    get_order_refunded_minor,
    evaluate_kashier_order_reconciliation
};

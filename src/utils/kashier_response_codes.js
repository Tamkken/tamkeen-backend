const KASHIER_SUCCESS_RESPONSE_CODES = new Set([
    "0",
    "00",
    "11",
    "16",
    "APPROVED_AUTO",
    "APPROVED_PENDING_SETTLEMENT",
    "k_6"
]);

// Codes that say "we do not know the outcome yet". Kashier documents that
// k_timeout must be reconciled against the order, never read as success or
// failure. The same applies to the other in-progress / unknown results below.
const KASHIER_INDETERMINATE_RESPONSE_CODES = new Set([
    "k_timeout",
    "k_101",
    "TIMED_OUT",
    "SUBMITTED",
    "UNKNOWN",
    "PENDING",
    "LOCK_FAILURE",
    "AUTHENTICATION_IN_PROGRESS",
    "DEFERRED_TRANSACTION_RECEIVED",
    // Intermediate card-enrolment / 3-D Secure steps. Kashier lists them as
    // codes that "can arrive as a transactionResponseCode"; none of them is a
    // decline, so they must not close the attempt as failed.
    "CARD_ENROLLED",
    "ACS_SUCCESS",
    "AUTHENTICATION_SUCCESSFUL",
    "AUTHENTICATION_ATTEMPTED",
    // Wallet "request to pay" was sent; the payer has not answered yet.
    "k_4"
]);

function is_kashier_indeterminate_response_code(response_code) {
    if (response_code === null || response_code === undefined) {
        return false;
    }

    return KASHIER_INDETERMINATE_RESPONSE_CODES.has(
        String(response_code).trim()
    );
}

function is_kashier_success_response_code(response_code) {
    if (response_code === null || response_code === undefined) {
        return false;
    }

    // Kashier documents response-code matching as case-sensitive.
    // In particular, APPROVED can be an intermediate 3DS result and
    // must not grant course access on its own.
    return KASHIER_SUCCESS_RESPONSE_CODES.has(
        String(response_code).trim()
    );
}

module.exports = {
    is_kashier_success_response_code,
    is_kashier_indeterminate_response_code
};

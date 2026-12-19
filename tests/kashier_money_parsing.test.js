const test = require("node:test");
const assert = require("node:assert/strict");

const {
    to_minor_units,
    amount_matches,
    get_order_refunded_minor
} = require("../src/utils/kashier_order_reconciliation");
const {
    compute_refund_state,
    reversal_amount_is_valid
} = require("../src/utils/kashier_webhook_policy");
const {
    is_kashier_indeterminate_response_code,
    is_kashier_success_response_code
} = require("../src/utils/kashier_response_codes");

test("to_minor_units accepts clean amounts as numbers or plain decimal text", () => {
    assert.equal(to_minor_units(350), 35000);
    assert.equal(to_minor_units("350"), 35000);
    assert.equal(to_minor_units("350.00"), 35000);
    assert.equal(to_minor_units("  350.5 "), 35050);
    assert.equal(to_minor_units(0), 0);
    assert.equal(to_minor_units("0"), 0);
    // Binary floating point noise must not break a real Kashier amount.
    assert.equal(to_minor_units(11179.51), 1117951);
    assert.equal(to_minor_units("11179.51"), 1117951);
    assert.equal(to_minor_units(0.1 + 0.2), 30);
});

test("to_minor_units refuses everything that is not a clean money amount", () => {
    const hostile = [
        null, undefined, "", " ", [], [350], {}, true, false,
        "0x15e", "1e2", "350abc", "abc", "-5", -1, "+5",
        NaN, Infinity, -Infinity, 1e20, "1,000", "350.004", 350.004
    ];

    for (const value of hostile) {
        assert.equal(
            to_minor_units(value),
            null,
            `expected ${JSON.stringify(value)} to be rejected`
        );
    }
});

test("amount_matches never matches a value that is not a real amount", () => {
    assert.equal(amount_matches(350, 350), true);
    assert.equal(amount_matches("350.00", 350), true);
    assert.equal(amount_matches([350], 350), false);
    assert.equal(amount_matches("0x15e", 350), false);
    assert.equal(amount_matches(true, 1), false);
    assert.equal(amount_matches(null, 0), false);
});

test("refund helpers cannot be fooled by booleans, arrays or hex text", () => {
    assert.equal(compute_refund_state(350, 0, true), null);
    assert.equal(compute_refund_state(350, 0, null), null);
    assert.equal(compute_refund_state(350, 0, [350]), null);
    assert.equal(reversal_amount_is_valid(350, true), false);
    assert.equal(reversal_amount_is_valid(350, [350]), false);
    assert.equal(reversal_amount_is_valid(350, "0x15e"), false);

    assert.deepEqual(compute_refund_state(350, 0, 350), {
        refunded_total: 350,
        fully_refunded: true
    });
    assert.deepEqual(compute_refund_state(350, 100, "50.00"), {
        refunded_total: 150,
        fully_refunded: false
    });
});

test("an order without totalRefundedAmount counts as nothing refunded, a garbage one as unreadable", () => {
    assert.equal(get_order_refunded_minor({}), 0);
    assert.equal(get_order_refunded_minor({ totalRefundedAmount: null }), 0);
    assert.equal(get_order_refunded_minor({ totalRefundedAmount: 150 }), 15000);
    assert.equal(get_order_refunded_minor({ totalRefundedAmount: "abc" }), null);
    assert.equal(get_order_refunded_minor({ totalRefundedAmount: [1] }), null);
});

test("intermediate 3-D Secure / wallet codes are unknown outcomes, never declines or approvals", () => {
    for (const code of [
        "k_timeout", "k_101", "TIMED_OUT", "SUBMITTED", "UNKNOWN", "PENDING",
        "LOCK_FAILURE", "AUTHENTICATION_IN_PROGRESS", "DEFERRED_TRANSACTION_RECEIVED",
        "CARD_ENROLLED", "ACS_SUCCESS", "AUTHENTICATION_SUCCESSFUL",
        "AUTHENTICATION_ATTEMPTED", "k_4"
    ]) {
        assert.equal(is_kashier_indeterminate_response_code(code), true, code);
        assert.equal(is_kashier_success_response_code(code), false, code);
    }

    // Real declines stay declines.
    for (const code of ["DECLINED", "INSUFFICIENT_FUNDS", "EXPIRED_CARD", "ACS_FAILED", "AUTHENTICATION_FAILED", "k_7"]) {
        assert.equal(is_kashier_indeterminate_response_code(code), false, code);
    }

    // Matching is exact and case-sensitive, as Kashier documents.
    assert.equal(is_kashier_indeterminate_response_code("K_4"), false);
});

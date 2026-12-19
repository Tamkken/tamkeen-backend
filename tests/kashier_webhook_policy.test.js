const test = require("node:test");
const assert = require("node:assert/strict");

const {
    normalize_event,
    get_required_signed_fields,
    classify_webhook,
    compute_refund_state,
    reversal_amount_is_valid
} = require("../src/utils/kashier_webhook_policy");

test("event names are normalised", () => {
    assert.equal(normalize_event(" PAY "), "pay");
    assert.equal(normalize_event(undefined), "");
});

test("pay events require the response code to be signed, refunds do not", () => {
    assert.ok(get_required_signed_fields("pay").includes("transactionResponseCode"));
    assert.ok(!get_required_signed_fields("refund").includes("transactionResponseCode"));
    assert.ok(get_required_signed_fields("refund").includes("amount"));
    assert.deepEqual(get_required_signed_fields("capture"), []);
});

test("pay events are classified by status, never by event name alone", () => {
    assert.equal(classify_webhook("pay", "SUCCESS").action, "payment_success");
    assert.equal(classify_webhook("pay", "FAILURE").action, "payment_failure");
    assert.equal(classify_webhook("pay", "PENDING").action, "ignore");
    assert.equal(classify_webhook("pay", "WEIRD").action, "ignore");
});

test("only successful reversals are acted on", () => {
    for (const event of ["refund", "partial_refund", "void", "reversal"]) {
        assert.equal(classify_webhook(event, "SUCCESS").action, "reversal_success");
        assert.equal(classify_webhook(event, "FAILURE").action, "ignore");
        assert.equal(classify_webhook(event, "PENDING").action, "ignore");
    }
});

test("unrelated events are ignored", () => {
    assert.equal(classify_webhook("authorize", "SUCCESS").action, "ignore");
    assert.equal(classify_webhook("capture", "SUCCESS").action, "ignore");
    assert.equal(classify_webhook("reject", "SUCCESS").action, "ignore");
});

test("refund totals are computed safely in minor units", () => {
    assert.deepEqual(compute_refund_state(350, 0, 350), { refunded_total: 350, fully_refunded: true });
    assert.deepEqual(compute_refund_state(350, 0, 100), { refunded_total: 100, fully_refunded: false });
    assert.deepEqual(compute_refund_state(350, 100, 250), { refunded_total: 350, fully_refunded: true });
    // Never exceeds the original payment even if Kashier repeats an event.
    assert.deepEqual(compute_refund_state(350, 300, 300), { refunded_total: 350, fully_refunded: true });
    // 0.1 + 0.2 style float drift must not leave a payment "almost refunded".
    assert.equal(compute_refund_state(1, 0.1, 0.9).fully_refunded, true);
});

test("invalid refund amounts are rejected", () => {
    assert.equal(compute_refund_state(350, 0, 0), null);
    assert.equal(compute_refund_state(350, 0, -5), null);
    assert.equal(compute_refund_state(350, 0, "abc"), null);
});

test("a reversal cannot be larger than the payment", () => {
    assert.equal(reversal_amount_is_valid(350, 350), true);
    assert.equal(reversal_amount_is_valid(350, 100.5), true);
    assert.equal(reversal_amount_is_valid(350, 350.01), false);
    assert.equal(reversal_amount_is_valid(350, 0), false);
});

test("a FAILURE with an unknown-outcome code is ignored, a real decline is still a failure", () => {
    for (const code of ["k_timeout", "LOCK_FAILURE", "TIMED_OUT", "SUBMITTED", "k_101"]) {
        assert.deepEqual(
            classify_webhook("pay", "FAILURE", code),
            { action: "ignore", reason: "indeterminate_failure_code" },
            code
        );
    }

    assert.equal(classify_webhook("pay", "FAILURE", "DECLINED").action, "payment_failure");
    assert.equal(classify_webhook("pay", "FAILURE", "51").action, "payment_failure");
    assert.equal(classify_webhook("pay", "FAILURE").action, "payment_failure");
    // The code never turns a SUCCESS into something else.
    assert.equal(classify_webhook("pay", "SUCCESS", "k_timeout").action, "payment_success");
});

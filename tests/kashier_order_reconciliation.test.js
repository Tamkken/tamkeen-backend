const test = require("node:test");
const assert = require("node:assert/strict");

const {
    amount_matches,
    evaluate_kashier_order_reconciliation
} = require("../src/utils/kashier_order_reconciliation");

const payment = {
    merchant_order_id: "EDUAI-TEST-ORDER-123",
    amount: 350,
    currency: "EGP"
};

function make_order(overrides = {}) {
    return {
        merchantOrderId: payment.merchant_order_id,
        merchantId: "MID-TEST-123",
        order: {
            amount: 350,
            currency: "EGP"
        },
        status: "CAPTURED",
        totalCapturedAmount: 350,
        totalRefundedAmount: 0,
        transactions: [{
            operation: "pay",
            transactionId: "TX-RECON-123",
            status: "SUCCESS",
            amount: 350,
            currency: "EGP",
            transactionResponseCode: "00",
            reconcilation: "OK",
            merchantWebhookReconciliation: "Failed"
        }],
        ...overrides
    };
}

test("amount comparison is performed in minor currency units", () => {
    assert.equal(amount_matches("350.00", 350), true);
    assert.equal(amount_matches(350.01, 350), false);
});

test("captured and provider-reconciled pay transaction confirms payment even if webhook delivery failed", () => {
    const result = evaluate_kashier_order_reconciliation(
        make_order(),
        payment,
        "MID-TEST-123"
    );

    assert.equal(result.outcome, "succeeded");
    assert.equal(result.transaction.transactionId, "TX-RECON-123");
});

test("APPROVED is accepted only for a final pay transaction on a CAPTURED order", () => {
    const order = make_order({
        transactions: [{
            operation: "3dsecure_verify",
            transactionId: "TX-3DS",
            status: "SUCCESS",
            amount: 350,
            currency: "EGP",
            transactionResponseCode: "APPROVED",
            reconcilation: "OK"
        }, {
            operation: "pay",
            transactionId: "TX-PAY",
            status: "SUCCESS",
            amount: 350,
            currency: "EGP",
            transactionResponseCode: "APPROVED",
            reconcilation: "OK"
        }]
    });

    const result = evaluate_kashier_order_reconciliation(
        order,
        payment,
        "MID-TEST-123"
    );

    assert.equal(result.outcome, "succeeded");
    assert.equal(result.transaction.transactionId, "TX-PAY");
});

test("intermediate 3DS transaction alone never confirms a payment", () => {
    const order = make_order({
        status: "INITIATED",
        transactions: [{
            operation: "3dsecure_verify",
            transactionId: "TX-3DS",
            status: "SUCCESS",
            amount: 350,
            currency: "EGP",
            transactionResponseCode: "APPROVED",
            reconcilation: "NA"
        }]
    });

    assert.equal(
        evaluate_kashier_order_reconciliation(order, payment, "MID-TEST-123").outcome,
        "pending"
    );
});

function pay_transaction(overrides = {}) {
    return {
        operation: "pay",
        transactionId: "TX-PAY",
        status: "SUCCESS",
        amount: 350,
        currency: "EGP",
        transactionResponseCode: "00",
        reconcilation: "OK",
        ...overrides
    };
}

test("CAPTURED order whose pay transaction is still NA is confirmed (NA means not yet reconciled)", () => {
    const order = make_order({ transactions: [pay_transaction({ reconcilation: "NA" })] });
    const result = evaluate_kashier_order_reconciliation(order, payment, "MID-TEST-123");

    assert.equal(result.outcome, "succeeded");
    assert.equal(result.transaction.transactionId, "TX-PAY");
});

test("a missing reconcilation field is treated like NA", () => {
    const transaction = pay_transaction();
    delete transaction.reconcilation;

    const order = make_order({ transactions: [transaction] });

    assert.equal(
        evaluate_kashier_order_reconciliation(order, payment, "MID-TEST-123").outcome,
        "succeeded"
    );
});

test("CAPTURED order whose pay transaction reconciliation Failed goes to manual review", () => {
    const order = make_order({ transactions: [pay_transaction({ reconcilation: "Failed" })] });
    const result = evaluate_kashier_order_reconciliation(order, payment, "MID-TEST-123");

    assert.equal(result.outcome, "mismatch");
    assert.equal(result.reason, "pay_transaction_reconciliation_failed");
});

test("CAPTURED order whose pay transaction is Not_Exists stays pending", () => {
    const order = make_order({ transactions: [pay_transaction({ reconcilation: "Not_Exists" })] });

    assert.equal(
        evaluate_kashier_order_reconciliation(order, payment, "MID-TEST-123").outcome,
        "pending"
    );
});

test("a FAILED order with an unknown-outcome code (k_timeout) is not treated as a confirmed failure", () => {
    const order = make_order({
        status: "FAILED",
        totalCapturedAmount: 0,
        transactions: [pay_transaction({
            status: "FAILURE",
            transactionResponseCode: "k_timeout",
            reconcilation: "OK"
        })]
    });

    assert.equal(
        evaluate_kashier_order_reconciliation(order, payment, "MID-TEST-123").outcome,
        "pending"
    );
});

test("the refunded amount of an order is read in piasters and unreadable values are rejected", () => {
    const { get_order_refunded_minor } = require("../src/utils/kashier_order_reconciliation");

    assert.equal(get_order_refunded_minor({ totalRefundedAmount: 12.5 }), 1250);
    assert.equal(get_order_refunded_minor({}), 0);
    assert.equal(get_order_refunded_minor({ totalRefundedAmount: "abc" }), null);
    assert.equal(get_order_refunded_minor({ totalRefundedAmount: -1 }), null);
});

test("confirmed provider failure is classified as failed, not successful", () => {
    const order = make_order({
        status: "FAILED",
        totalCapturedAmount: 0,
        transactions: [{
            operation: "pay",
            transactionId: "TX-FAILED",
            status: "FAILURE",
            amount: 350,
            currency: "EGP",
            transactionResponseCode: "DECLINED",
            reconcilation: "OK"
        }]
    });

    assert.equal(
        evaluate_kashier_order_reconciliation(order, payment, "MID-TEST-123").outcome,
        "failed"
    );
});

test("reconciliation verdict OK alone does not mean the payment succeeded", () => {
    const order = make_order({
        status: "FAILED",
        totalCapturedAmount: 0,
        transactions: [{
            operation: "pay",
            transactionId: "TX-FAILED",
            status: "FAILURE",
            amount: 350,
            currency: "EGP",
            transactionResponseCode: "DECLINED",
            reconcilation: "OK"
        }]
    });

    assert.equal(
        evaluate_kashier_order_reconciliation(order, payment, "MID-TEST-123").outcome,
        "failed"
    );
});

test("contradictory approved code on a failure stays unresolved", () => {
    const order = make_order({
        status: "FAILED",
        totalCapturedAmount: 0,
        transactions: [{
            operation: "pay",
            transactionId: "TX-CONFLICT",
            status: "FAILURE",
            amount: 350,
            currency: "EGP",
            transactionResponseCode: "00",
            reconcilation: "OK"
        }]
    });

    assert.equal(
        evaluate_kashier_order_reconciliation(order, payment, "MID-TEST-123").outcome,
        "pending"
    );
});

test("amount, currency, merchant and merchant order mismatches are never confirmed", () => {
    const amount_mismatch = make_order({ order: { amount: 351, currency: "EGP" } });
    const currency_mismatch = make_order({ order: { amount: 350, currency: "USD" } });
    const merchant_mismatch = make_order({ merchantId: "MID-OTHER" });
    const order_mismatch = make_order({ merchantOrderId: "OTHER-ORDER" });

    assert.equal(evaluate_kashier_order_reconciliation(amount_mismatch, payment, "MID-TEST-123").outcome, "mismatch");
    assert.equal(evaluate_kashier_order_reconciliation(currency_mismatch, payment, "MID-TEST-123").outcome, "mismatch");
    assert.equal(evaluate_kashier_order_reconciliation(merchant_mismatch, payment, "MID-TEST-123").outcome, "mismatch");
    assert.equal(evaluate_kashier_order_reconciliation(order_mismatch, payment, "MID-TEST-123").outcome, "mismatch");
});

test("refund amount prevents automatic activation because refund lifecycle is not enabled", () => {
    const order = make_order({ totalRefundedAmount: 50 });

    assert.equal(
        evaluate_kashier_order_reconciliation(order, payment, "MID-TEST-123").outcome,
        "pending"
    );
});

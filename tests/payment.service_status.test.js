const test = require("node:test");
const assert = require("node:assert/strict");

const {
    get_provider_transaction_status_result
} = require("../src/utils/kashier_transaction_status");

test("successful webhook is confirmed by a successful provider transaction", () => {
    assert.equal(
        get_provider_transaction_status_result("SUCCESS", "SUCCESS"),
        "confirmed"
    );
});

test("successful webhook accepts provider success aliases", () => {
    assert.equal(
        get_provider_transaction_status_result("SUCCESS", "APPROVED"),
        "confirmed"
    );

    assert.equal(
        get_provider_transaction_status_result("SUCCESS", "CAPTURED"),
        "confirmed"
    );
});

test("failed webhook is confirmed only by a failed provider transaction", () => {
    assert.equal(
        get_provider_transaction_status_result("FAILURE", "FAILURE"),
        "confirmed"
    );
});

test("terminal webhook is retryable while provider transaction is pending", () => {
    assert.equal(
        get_provider_transaction_status_result("SUCCESS", "PENDING"),
        "pending"
    );

    assert.equal(
        get_provider_transaction_status_result("FAILURE", "PENDING"),
        "pending"
    );
});

test("opposite terminal states are rejected as a mismatch", () => {
    assert.equal(
        get_provider_transaction_status_result("SUCCESS", "FAILURE"),
        "mismatch"
    );

    assert.equal(
        get_provider_transaction_status_result("FAILURE", "SUCCESS"),
        "mismatch"
    );
});

test("missing provider status remains retryable", () => {
    assert.equal(
        get_provider_transaction_status_result("SUCCESS", ""),
        "pending"
    );
});

test("unsupported webhook status is rejected", () => {
    assert.equal(
        get_provider_transaction_status_result("UNKNOWN", "SUCCESS"),
        "mismatch"
    );
});

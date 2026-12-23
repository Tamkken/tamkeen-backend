
const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");

process.env.KASHIER_PAYMENT_API_KEY = "11111";

const {
    verify_kashier_webhook_signature
} = require("../src/utils/kashier_signature");

function create_signature(data) {
    const signature_payload = [...data.signatureKeys]
        .sort()
        .map((key) => `${key}=${encodeURIComponent(String(data[key]))}`)
        .join("&");

    return crypto
        .createHmac("sha256", process.env.KASHIER_PAYMENT_API_KEY)
        .update(signature_payload)
        .digest("hex");
}

function create_webhook_data() {
    return {
        amount: 35000,
        currency: "EGP",
        merchantOrderId: "EDUAI-TEST-ORDER-1",
        status: "SUCCESS",
        transactionId: "TX-TEST-123",
        transactionResponseCode: "00",
        signatureKeys: [
            "amount",
            "currency",
            "merchantOrderId",
            "status",
            "transactionId",
            "transactionResponseCode"
        ]
    };
}

test("Kashier webhook signature accepts a valid HMAC", () => {
    const data = create_webhook_data();

    assert.equal(
        verify_kashier_webhook_signature(data, create_signature(data)),
        true
    );
});

test("Kashier webhook signature rejects a modified amount", () => {
    const data = create_webhook_data();
    const signature = create_signature(data);

    data.amount = 1;

    assert.equal(
        verify_kashier_webhook_signature(data, signature),
        false
    );
});

test("Kashier webhook signature rejects unsigned required fields", () => {
    const data = create_webhook_data();

    data.signatureKeys = data.signatureKeys.filter(
        (key) => key !== "merchantOrderId"
    );

    assert.equal(
        verify_kashier_webhook_signature(data, create_signature(data)),
        false
    );
});

test("Kashier signature matches the official published reference example", () => {
    const data = {
        amount: 1,
        channel: "online | e-commerce",
        currency: "EGP",
        kashierOrderId: "9ad06b17-755b-4e21-9774-aff3e2726ac9",
        merchantOrderId: "1653481557813",
        method: "card",
        orderReference: "TEST-ORD-38855",
        status: "SUCCESS",
        transactionId: "TX-249893963",
        transactionResponseCode: "00",
        signatureKeys: [
            "amount",
            "channel",
            "currency",
            "kashierOrderId",
            "merchantOrderId",
            "method",
            "orderReference",
            "status",
            "transactionId",
            "transactionResponseCode"
        ]
    };

    const official_signature = "9610477b2255b2a8ef84fd89adfaa5f1305ff9c20324205851890f1ea03109f4";

    assert.equal(
        verify_kashier_webhook_signature(data, official_signature),
        true
    );
});

test("signature payload uses strict RFC 3986 encoding like Kashier's reference code", () => {
    const { create_kashier_signature_payload } = require("../src/utils/kashier_signature");

    const payload = create_kashier_signature_payload({
        orderReference: "A!B'C(D)E*F G",
        signatureKeys: ["orderReference"]
    });

    assert.equal(payload, "orderReference=A%21B%27C%28D%29E%2AF%20G");
});

test("signed null values are rendered as a bare key, absent keys are skipped", () => {
    const { create_kashier_signature_payload } = require("../src/utils/kashier_signature");

    assert.equal(
        create_kashier_signature_payload({
            a: "1",
            b: null,
            signatureKeys: ["a", "b", "c"]
        }),
        "a=1&b"
    );
});

test("signature payload rejects nested values and prototype keys", () => {
    const { create_kashier_signature_payload } = require("../src/utils/kashier_signature");

    assert.equal(
        create_kashier_signature_payload({ a: { x: 1 }, signatureKeys: ["a"] }),
        null
    );

    assert.equal(
        create_kashier_signature_payload({ signatureKeys: ["constructor"] }),
        null
    );
});

test("a required field that is signed but null is rejected", () => {
    const data = create_webhook_data();
    data.transactionResponseCode = null;

    const payload_signature = crypto
        .createHmac("sha256", process.env.KASHIER_PAYMENT_API_KEY)
        .update(
            [...data.signatureKeys].sort().map((key) =>
                data[key] === null ? key : `${key}=${encodeURIComponent(String(data[key]))}`
            ).join("&")
        )
        .digest("hex");

    assert.equal(verify_kashier_webhook_signature(data, payload_signature), false);
});

test("uppercase hex signatures are accepted", () => {
    const data = create_webhook_data();

    assert.equal(
        verify_kashier_webhook_signature(data, create_signature(data).toUpperCase()),
        true
    );
});

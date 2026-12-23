const test = require("node:test");
const assert = require("node:assert/strict");

const {
    encode_kashier_merchant_redirect
} = require("../src/utils/kashier_payment_session");

test("merchantRedirect stays a valid URL after URI encoding", () => {
    const redirect_url = "https://eduai.example/payment-result?source=checkout&lang=ar";
    const result = encode_kashier_merchant_redirect(redirect_url);

    assert.equal(result, redirect_url);
    assert.doesNotThrow(() => new URL(result));
    assert.equal(new URL(result).protocol, "https:");
});

test("merchantRedirect encodes unsafe characters without encoding the whole URL", () => {
    const redirect_url = "https://eduai.example/payment result?name=Ahmed Ali";
    const result = encode_kashier_merchant_redirect(redirect_url);

    assert.match(result, /^https:\/\/eduai\.example\//);
    assert.ok(result.includes("payment%20result"));
    assert.ok(result.includes("name=Ahmed%20Ali"));
    assert.doesNotThrow(() => new URL(result));
});

test("merchantRedirect rejects non-HTTPS URLs", () => {
    assert.throws(
        () => encode_kashier_merchant_redirect("http://localhost/payment-result"),
        /must use HTTPS/
    );
});

test("merchantRedirect rejects malformed URLs", () => {
    assert.throws(
        () => encode_kashier_merchant_redirect("not-a-url"),
        /valid URL/
    );
});

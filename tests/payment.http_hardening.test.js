const test = require("node:test");
const assert = require("node:assert/strict");
const app = require("../src/app");
const {
    get_kashier_config,
    get_kashier_config_warnings
} = require("../src/config/kashier");

async function with_server(callback) {
    const server = app.listen(0, "127.0.0.1");

    await new Promise((resolve, reject) => {
        server.once("listening", resolve);
        server.once("error", reject);
    });

    try {
        await callback(`http://127.0.0.1:${server.address().port}`);
    } finally {
        server.closeAllConnections();
        await new Promise((resolve) => server.close(resolve));
    }
}

test("every response carries the baseline security headers and hides the framework", async () => {
    await with_server(async (base) => {
        const response = await fetch(`${base}/api/health`);

        assert.equal(response.headers.get("x-content-type-options"), "nosniff");
        assert.equal(response.headers.get("x-frame-options"), "DENY");
        assert.equal(response.headers.get("referrer-policy"), "strict-origin-when-cross-origin");
        assert.equal(response.headers.get("x-powered-by"), null);
    });
});

test("payment API responses are never cacheable, even errors", async () => {
    await with_server(async (base) => {
        // No login cookie -> 401, still must not be cached.
        const response = await fetch(`${base}/api/payments/get_my_payments`);

        assert.equal(response.status, 401);
        assert.equal(response.headers.get("cache-control"), "no-store");
        assert.equal(response.headers.get("pragma"), "no-cache");
    });
});

test("non-payment routes are not forced to no-store", async () => {
    await with_server(async (base) => {
        const response = await fetch(`${base}/api/health`);

        assert.notEqual(response.headers.get("cache-control"), "no-store");
    });
});

test("the public webhook endpoint refuses an oversized body instead of buffering it", async () => {
    await with_server(async (base) => {
        const big_body = JSON.stringify({
            event: "pay",
            data: { padding: "x".repeat(40 * 1024) }
        });

        const response = await fetch(`${base}/api/payments/kashier_webhook`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: big_body
        });

        assert.equal(response.status, 413);
    });
});

test("a normal-sized forged webhook is still rejected as before (400 here, never accepted)", async () => {
    await with_server(async (base) => {
        const response = await fetch(`${base}/api/payments/kashier_webhook`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ event: "pay", data: { status: "SUCCESS" } })
        });

        assert.equal(response.status, 400);
    });
});

// ----------------------------------------------------- boot configuration

function base_env(overrides = {}) {
    return {
        KASHIER_MODE: "test",
        KASHIER_PAYMENT_API_KEY: "11111",
        KASHIER_SECRET_KEY: "ksk_test_secret",
        KASHIER_MID: "MID-1-1",
        KASHIER_MERCHANT_REDIRECT_URL: "https://shop.example.com/payment-result",
        KASHIER_WEBHOOK_URL: "https://shop.example.com/api/payments/kashier_webhook",
        ...overrides
    };
}

test("a correct Kashier setup produces no warnings", () => {
    const env = base_env();
    const config = get_kashier_config(env);

    assert.deepEqual(get_kashier_config_warnings(config, env), []);
});

test("a wrong webhook path or redirect path is reported at boot", () => {
    const env = base_env({
        KASHIER_WEBHOOK_URL: "https://shop.example.com/webhook",
        KASHIER_MERCHANT_REDIRECT_URL: "https://shop.example.com/done"
    });
    const warnings = get_kashier_config_warnings(get_kashier_config(env), env);

    assert.equal(warnings.length, 2);
    assert.match(warnings[0], /kashier_webhook/);
    assert.match(warnings[1], /payment-result/);
});

test("trailing slashes do not trigger false warnings", () => {
    const env = base_env({
        KASHIER_WEBHOOK_URL: "https://shop.example.com/api/payments/kashier_webhook/",
        KASHIER_MERCHANT_REDIRECT_URL: "https://shop.example.com/payment-result/"
    });

    assert.deepEqual(
        get_kashier_config_warnings(get_kashier_config(env), env),
        []
    );
});

test("production running in Kashier test mode, or without TRUST_PROXY, is reported", () => {
    const env = base_env({ NODE_ENV: "production" });
    const warnings = get_kashier_config_warnings(get_kashier_config(env), env);

    assert.equal(warnings.length, 2);
    assert.ok(warnings.some((text) => /KASHIER_MODE is test/.test(text)));
    assert.ok(warnings.some((text) => /TRUST_PROXY/.test(text)));

    const fixed = base_env({
        NODE_ENV: "production",
        KASHIER_MODE: "live",
        KASHIER_SECRET_KEY: "ksk_live_secret",
        TRUST_PROXY: "1"
    });

    assert.deepEqual(
        get_kashier_config_warnings(get_kashier_config(fixed), fixed),
        []
    );
});

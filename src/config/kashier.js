// Single source of truth for Kashier configuration.
// Used by the payment service (per request) and by server.js (fail fast at boot).

function get_kashier_config(env = process.env) {
    const mode = (env.KASHIER_MODE || "test").trim();

    const payment_api_key = env.KASHIER_PAYMENT_API_KEY?.trim();
    const secret_key = env.KASHIER_SECRET_KEY?.trim();
    const merchant_id = env.KASHIER_MID?.trim();
    const redirect_value = env.KASHIER_MERCHANT_REDIRECT_URL?.trim();
    const webhook_value = env.KASHIER_WEBHOOK_URL?.trim();

    if (!["test", "live"].includes(mode)) {
        throw new Error("KASHIER_MODE must be test or live");
    }

    if (
        !payment_api_key ||
        !secret_key ||
        !merchant_id ||
        !redirect_value ||
        !webhook_value
    ) {
        throw new Error("Kashier environment variables are incomplete");
    }

    // Detect accidental test/live Secret Key mismatch.
    if (mode === "test" && secret_key.startsWith("ksk_live_")) {
        throw new Error("Live Secret Key cannot be used in test mode");
    }

    if (mode === "live" && secret_key.startsWith("ksk_test_")) {
        throw new Error("Test Secret Key cannot be used in live mode");
    }

    if (!merchant_id.startsWith("MID-")) {
        throw new Error("KASHIER_MID must begin with MID-");
    }

    let redirect_url;
    let webhook_url;

    try {
        redirect_url = new URL(redirect_value);
        webhook_url = new URL(webhook_value);
    } catch (error) {
        throw new Error("Kashier URLs must be valid URLs");
    }

    if (redirect_url.protocol !== "https:") {
        throw new Error("Merchant Redirect must use public HTTPS");
    }

    if (
        webhook_url.protocol !== "https:" ||
        ["localhost", "127.0.0.1", "::1", "[::1]"].includes(webhook_url.hostname)
    ) {
        throw new Error("Kashier Webhook must use public HTTPS");
    }

    // In live mode the browser redirect must not point at a tunnel or local host.
    if (mode === "live") {
        const blocked = /(^|\.)(ngrok(-free)?\.(app|io|dev)|loca\.lt|trycloudflare\.com)$/i;

        if (
            blocked.test(redirect_url.hostname) ||
            blocked.test(webhook_url.hostname) ||
            ["localhost", "127.0.0.1"].includes(redirect_url.hostname)
        ) {
            throw new Error("Live mode cannot use a tunnel or local URL for Kashier redirects/webhooks");
        }
    }

    return {
        mode,
        payment_api_key,
        secret_key,
        merchant_id,
        merchant_redirect_url: redirect_url.toString(),
        webhook_url: webhook_url.toString(),
        api_url: mode === "test"
            ? "https://test-api.kashier.io"
            : "https://api.kashier.io"
    };
}

module.exports = { get_kashier_config };

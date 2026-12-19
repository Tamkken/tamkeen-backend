
require("dotenv").config();

const crypto = require("node:crypto");

function required_env(name) {
    const value = process.env[name]?.trim();

    if (!value) {
        throw new Error(`${name} is missing from .env`);
    }

    return value;
}

async function main() {
    if (process.env.KASHIER_MODE !== "test") {
        throw new Error(
            "This test only works with KASHIER_MODE=test"
        );
    }

    const payment_api_key = required_env(
        "KASHIER_PAYMENT_API_KEY"
    );

    const secret_key = required_env(
        "KASHIER_SECRET_KEY"
    );

    const merchant_id = required_env(
        "KASHIER_MID"
    );

    const redirect_url = new URL(
        required_env("KASHIER_MERCHANT_REDIRECT_URL")
    );

    const webhook_url = new URL(
        required_env("KASHIER_WEBHOOK_URL")
    );

    if (secret_key.startsWith("ksk_live_")) {
        throw new Error(
            "A LIVE Secret Key cannot be used in test mode"
        );
    }

    if (!merchant_id.startsWith("MID-")) {
        throw new Error(
            "KASHIER_MID must start with MID-"
        );
    }

    if (redirect_url.protocol !== "https:") {
        throw new Error(
            "Merchant Redirect must be public HTTPS, not localhost"
        );
    }

    if (
        webhook_url.protocol !== "https:" ||
        ["localhost", "127.0.0.1", "::1"].includes(
            webhook_url.hostname
        )
    ) {
        throw new Error(
            "Webhook URL must be public HTTPS"
        );
    }

    const order_id =
        `EDUAI-DIAG-${Date.now()}-${crypto.randomBytes(4).toString("hex")}`;

    const request_body = {
        expireAt: new Date(
            Date.now() + 30 * 60 * 1000
        ).toISOString(),

        maxFailureAttempts: 1,

        amount: "1.00",
        currency: "EGP",

        order: order_id,

        merchantId: merchant_id,

        merchantRedirect: redirect_url.toString(),

        serverWebhook: webhook_url.toString(),

        display: "ar",
        type: "one-time",
        allowedMethods: "card,wallet",
        failureRedirect: true,

        customer: {
            email: "eduai-connection-test@example.com",
            reference: "eduai-connection-test"
        }
    };

    console.log("\nKASHIER TEST CONNECTION");
    console.log("-------------------------------");
    console.log("Mode: test");
    console.log("Payment API Key: present");
    console.log("Secret Key: present");
    console.log("Merchant ID: present");
    console.log("Creating a test session for 1.00 EGP.");
    console.log("No payment will be made by this request.");

    let response;
    let response_body;

    try {
        response = await fetch(
            "https://test-api.kashier.io/v3/payment/sessions",
            {
                method: "POST",

                headers: {
                    Authorization: secret_key,
                    "api-key": payment_api_key,
                    "Content-Type": "application/json"
                },

                body: JSON.stringify(request_body),

                signal: AbortSignal.timeout(15000)
            }
        );

    } catch (error) {
        throw new Error(
            `Network/timeout error: ${error.message}. This does not prove the keys are wrong.`
        );
    }

    const response_text = await response.text();

    try {
        response_body = JSON.parse(response_text);
    } catch (error) {
        response_body = null;
    }

    if (!response.ok) {
        const message =
            response_body?.message ||
            response_body?.error ||
            "No readable provider message";

        if (response.status === 401) {
            throw new Error(
                `Kashier HTTP 401: ${message}. Check the TEST Secret Key and TEST Payment API Key. Both must belong to the same test merchant.`
            );
        }

        if (response.status === 403) {
            throw new Error(
                `Kashier HTTP 403: ${message}. Check key permissions, IP allow-list, merchant account, and MID.`
            );
        }

        if (response.status === 400) {
            throw new Error(
                `Kashier HTTP 400: ${message}. Check merchantRedirect, MID, expiry, and request fields.`
            );
        }

        throw new Error(
            `Kashier HTTP ${response.status}: ${message}`
        );
    }

    if (
        typeof response_body?._id !== "string" ||
        typeof response_body?.sessionUrl !== "string"
    ) {
        throw new Error(
            "Kashier returned an unexpected session response"
        );
    }

    const checkout_url = new URL(
        response_body.sessionUrl
    );

    if (
        checkout_url.hostname !== "payments.kashier.io" ||
        checkout_url.searchParams.get("mode") !== "test"
    ) {
        throw new Error(
            "Kashier returned a checkout URL outside test mode"
        );
    }

    console.log("\nSUCCESS");
    console.log(
        "Kashier accepted the credentials and MID."
    );

    console.log("Test session created successfully.");
    console.log("Session ID:", response_body._id);

    console.log(
        "No payment was completed and no money was charged."
    );

    console.log(
        "Do not pay this diagnostic session. It is not connected to an EduAI Payment record."
    );
}

main().catch((error) => {
    console.error("\nKASHIER CONNECTION TEST FAILED:");
    console.error(error.message);

    process.exitCode = 1;
});

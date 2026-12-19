require("dotenv").config();

const merchant_order_id = process.argv[2]?.trim();
const mode = (process.env.KASHIER_MODE || "test").trim();
const secret_key = process.env.KASHIER_SECRET_KEY?.trim();

if (!merchant_order_id) {
    console.error("Usage: node scripts/diagnose_kashier_order.js <MERCHANT_ORDER_ID>");
    process.exit(1);
}

if (!secret_key) {
    console.error("KASHIER_SECRET_KEY is missing from .env");
    process.exit(1);
}

if (!["test", "live"].includes(mode)) {
    console.error("KASHIER_MODE must be test or live");
    process.exit(1);
}

const api_url = mode === "test"
    ? "https://test-api.kashier.io"
    : "https://api.kashier.io";

async function main() {
    const query = new URLSearchParams({
        search: merchant_order_id,
        page: "1",
        limit: "20"
    });

    const response = await fetch(
        `${api_url}/v3/payment/orders?${query.toString()}`,
        {
            method: "GET",
            headers: { Authorization: secret_key },
            signal: AbortSignal.timeout(15000)
        }
    );

    const raw_text = await response.text();
    let body;

    try {
        body = raw_text ? JSON.parse(raw_text) : null;
    } catch {
        console.error("Kashier returned a non-JSON response.");
        console.error("HTTP status:", response.status);
        process.exit(1);
    }

    if (!response.ok) {
        console.error("Kashier order lookup failed.");
        console.error("HTTP status:", response.status);
        console.error("Provider status:", body?.status || null);
        console.error("Provider message:", body?.message || body?.error || null);
        process.exit(1);
    }

    const orders = Array.isArray(body?.data) ? body.data : [];
    const order = orders.find((item) =>
        String(item?.merchantOrderId || "") === merchant_order_id
    );

    if (!order) {
        console.log(JSON.stringify({
            http_status: response.status,
            provider_status: body?.status || null,
            exact_order_found: false,
            returned_order_ids: orders
                .map((item) => item?.merchantOrderId)
                .filter(Boolean)
        }, null, 2));
        return;
    }

    const transactions = Array.isArray(order.transactions)
        ? order.transactions
        : [];

    // Deliberately exclude card data, tokens, customer details and API keys.
    const safe_result = {
        http_status: response.status,
        provider_status: body?.status || null,
        exact_order_found: true,
        order: {
            merchantOrderId: order.merchantOrderId || null,
            merchantId: order.merchantId || null,
            status: order.status || null,
            order_amount: order.order?.amount ?? null,
            order_currency: order.order?.currency ?? null,
            totalCapturedAmount: order.totalCapturedAmount ?? null,
            totalAuthorizedAmount: order.totalAuthorizedAmount ?? null,
            totalRefundedAmount: order.totalRefundedAmount ?? null,
            transaction_count: transactions.length,
            transactions: transactions.map((transaction) => ({
                operation: transaction.operation ?? null,
                status: transaction.status ?? null,
                transactionResponseCode: transaction.transactionResponseCode ?? null,
                reconcilation: transaction.reconcilation ?? null,
                merchantWebhookReconciliation: transaction.merchantWebhookReconciliation ?? null,
                transactionId: transaction.transactionId ?? null,
                amount: transaction.amount ?? null,
                currency: transaction.currency ?? null,
                isSettled: transaction.isSettled ?? null,
                targetedTransactionOperation: transaction.targetedTransactionOperation ?? null,
                targetedTransaction: transaction.targetedTransaction ?? null
            }))
        }
    };

    console.log(JSON.stringify(safe_result, null, 2));
}

main().catch((error) => {
    console.error("Could not inspect the Kashier order:", error.message);
    process.exitCode = 1;
});

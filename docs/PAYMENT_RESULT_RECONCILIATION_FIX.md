# EduAI — Payment result reconciliation fix

## Why the return page stayed on "under review"

The previous `renderPaymentResult()` page only read the local Payment document from MongoDB. If Kashier's redirect arrived before a webhook was delivered, or if webhook delivery/acknowledgement failed, the local Payment remained `pending`; the page polled the same local record ten times but never asked Kashier for its authoritative order state.

## What changed

1. Added authenticated `POST /api/payments/reconcile/:id` for the owning student only.
2. The backend queries Kashier's official `GET /v3/payment/orders?search=<merchantOrderId>` endpoint using the Secret Key in the `Authorization` header.
3. The provider search is a partial match, so the backend selects only an exact `merchantOrderId` match.
4. A payment is confirmed only when the order is `CAPTURED`, the merchant/order identity and amount/currency match, and a `pay` transaction is `SUCCESS`, matches the amount/currency, has a final approved response code, and has Kashier `reconcilation: "OK"`.
5. The code accepts `APPROVED` only in the specific final `operation: "pay"` transaction of a `CAPTURED` order with reconciliation `OK`. An intermediate 3DS operation with `APPROVED` is never sufficient.
6. A failure is recorded only when the order is terminal and its `pay` transaction has `status: "FAILURE"` and `reconcilation: "OK"`.
7. `NA`, `Failed`, `Not_Exists`, mismatches, partially refunded orders, and unknown statuses do not activate a subscription. They remain pending/manual review.
8. The status update and subscription creation run in one MongoDB transaction. The provider transaction ID unique index and subscription unique index remain in place.
9. The payment result page now asks the backend to reconcile a still-unresolved payment up to four times during its existing polling window. The browser never trusts `paymentStatus=SUCCESS` in the redirect query string.

## Files changed

- `src/services/payment.service.js`
- `src/controllers/payment.controller.js`
- `src/routes/payment.router.js`
- `src/utils/kashier_order_reconciliation.js` (new)
- `public/assets/js/app.js`
- `tests/kashier_order_reconciliation.test.js` (new)

## Test

```bash
node --test tests/kashier_order_reconciliation.test.js
node --check src/services/payment.service.js
node --check src/controllers/payment.controller.js
node --check src/routes/payment.router.js
node --check src/utils/kashier_order_reconciliation.js
node --check public/assets/js/app.js
```

The unit tests cover a captured payment whose webhook delivery failed, final `APPROVED` pay transaction handling, intermediate 3DS-only results, pending reconciliation, confirmed decline, merchant/order/amount/currency mismatches, and refund ambiguity.

## Kashier references

- Webhooks: https://developers.kashier.io/docs/webhooks
- Webhook payloads: https://developers.kashier.io/docs/webhooks/payloads
- Order reconciliation: https://developers.kashier.io/docs/accept-payments/order-reconciliation
- Look up an order and its transactions: https://developers.kashier.io/docs/api-reference/transactions/searchOrders
- Payment reason codes: https://developers.kashier.io/docs/accept-payments/payment-reason-codes

## Important

This change adds a recovery/reconciliation path; it does not replace the webhook. The webhook remains the normal event path. The API reconciliation is an authenticated server-to-server fallback used after the shopper returns. Refund/reversal lifecycle handling remains a separate feature and is intentionally not inferred from the return URL.

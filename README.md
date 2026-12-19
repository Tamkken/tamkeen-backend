# EduAI — Kashier reconciliation diagnostics and ngrok proxy fix

#---------------------------------------------------------------------------

# Project creation time

Thu, Dec 3 at 1:24 PM

#----------------------------------------------------------------------------
This package deliberately does **not** loosen the payment-success checks. The current logs show a CAPTURED order, but the application did not find a transaction satisfying its full confirmation predicate. Do not activate a subscription until the exact transaction fields have been inspected.

## Files

- `src/app.js`: trusts the local loopback proxy by default, which is appropriate when the ngrok agent on this machine forwards traffic to Express over loopback. Set `TRUST_PROXY` explicitly in production according to the hosting provider's proxy topology.
- `scripts/diagnose_kashier_order.js`: reads one exact Kashier order using the server-side secret key and prints only safe reconciliation fields. It does not print card data, customer fields, or credentials.

## Apply

Merge these files into the project root, replacing `src/app.js` and adding the script.

Optional `.env` setting for local ngrok development:

```env
TRUST_PROXY=loopback
```

Restart the server after changing `.env`:

```bash
npm start
```

## Diagnose the two orders seen in the server log

```bash
node scripts/diagnose_kashier_order.js EDUAI-1796817821837-d08a63a89143
node scripts/diagnose_kashier_order.js EDUAI-1796818590063-2c0d2d41f4d5
```

The script uses `KASHIER_MODE` and `KASHIER_SECRET_KEY` from `.env`. Keep the secret private. The output intentionally includes only merchant/order identifiers, order status and amounts, and transaction fields relevant to confirming the payment.

Send the JSON output back for review. Do not retry or create a second charge for an unresolved order.

## Production proxy setting

Do not blindly use `trust proxy: true`. Use the exact trusted proxy hop count or trusted proxy ranges documented by the hosting provider. For a one-hop reverse proxy, a hosting environment may use:

```env
TRUST_PROXY=1
```

Verify the provider's network topology before using this setting.

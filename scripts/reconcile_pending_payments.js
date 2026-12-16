// Safety net for lost webhooks. Schedule it every 10-15 minutes (cron, Render
// cron job, systemd timer...):
//
//   node scripts/reconcile_pending_payments.js
//
// It asks Kashier about payments that stayed pending/expired, grants access to
// the ones that were really paid, closes the ones nobody paid, and flags
// anything suspicious with review_required = true.
require("dotenv").config();

const mongoose = require("mongoose");

const connect_DB = require("../src/config/db");
const {
    sweep_pending_payments_service
} = require("../src/services/payment.service");

async function main() {
    await connect_DB();

    const summary = await sweep_pending_payments_service();

    console.log("[PAYMENT SWEEP DONE]", JSON.stringify(summary));

    if (summary.errors > 0) {
        process.exitCode = 1;
    }
}

main()
    .catch((error) => {
        console.error("[PAYMENT SWEEP FAILED]", error.message);
        process.exitCode = 1;
    })
    .finally(() => mongoose.disconnect());

// Safety net for lost webhooks. Schedule it every 10-15 minutes (cron, Render
// cron job, systemd timer...):
//
//   node scripts/reconcile_pending_payments.js
//
// It asks Kashier about payments that stayed pending/expired, grants access to
// the ones that were really paid, closes the ones nobody paid, and flags
// anything suspicious with review_required = true.
//
// Safe to schedule aggressively: a lease lock makes overlapping runs skip
// instead of working on the same payments twice, and a run stops by itself if
// Kashier is unreachable or the time budget is used up.
require("dotenv").config();

const os = require("node:os");
const crypto = require("node:crypto");
const mongoose = require("mongoose");

const connect_DB = require("../src/config/db");
const JobLock = require("../src/models/job_lock");
const {
    acquire_job_lock,
    release_job_lock
} = require("../src/utils/job_lock");
const {
    sweep_pending_payments_service
} = require("../src/services/payment.service");

const LOCK_NAME = "payments_sweep";
const MAX_RUNTIME_MS = Number(process.env.PAYMENT_SWEEP_MAX_RUNTIME_MS) || 4 * 60 * 1000;
// The lease outlives the run by a minute so a run that is still finishing its
// last Kashier call keeps the lock while it works.
const LOCK_TTL_MS = MAX_RUNTIME_MS + 60 * 1000;

async function main() {
    await connect_DB();

    const owner = `${os.hostname()}:${process.pid}:${crypto.randomUUID()}`;
    const acquired = await acquire_job_lock(JobLock, LOCK_NAME, owner, LOCK_TTL_MS);

    if (!acquired) {
        console.log("[PAYMENT SWEEP SKIPPED] another sweep is still running");
        return;
    }

    try {
        const summary = await sweep_pending_payments_service({
            max_runtime_ms: MAX_RUNTIME_MS
        });

        console.log("[PAYMENT SWEEP DONE]", JSON.stringify(summary));

        // A provider outage is reported as a failure so cron/monitoring sees it.
        if (summary.errors > 0 || summary.stopped_reason === "provider_unavailable") {
            process.exitCode = 1;
        }
    } finally {
        await release_job_lock(JobLock, LOCK_NAME, owner).catch((error) => {
            console.error("[PAYMENT SWEEP LOCK RELEASE ERROR]", error.message);
        });
    }
}

main()
    .catch((error) => {
        console.error("[PAYMENT SWEEP FAILED]", error.message);
        process.exitCode = 1;
    })
    .finally(() => mongoose.disconnect());

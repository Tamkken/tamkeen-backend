const mongoose = require("mongoose");

async function connect_DB() {
    if (!process.env.MONGO_URL) {
        throw new Error("MONGO_URL is required");
    }

    // Fail fast and predictably instead of hanging:
    //  - serverSelectionTimeoutMS: no reachable primary -> error in 10 s, so a
    //    webhook gets a 5xx (Kashier retries it) instead of timing out silently.
    //  - socketTimeoutMS: a dead connection cannot hold a request forever.
    //  - w: "majority": every write (not only transactions) survives a
    //    primary failover. retryWrites is on by default; stated for clarity.
    await mongoose.connect(process.env.MONGO_URL, {
        serverSelectionTimeoutMS: 10000,
        socketTimeoutMS: 45000,
        maxPoolSize: Number(process.env.MONGO_MAX_POOL_SIZE) || 20,
        retryWrites: true,
        w: "majority"
    });

    console.log("MongoDB connected successfully");
}

// The payment flow writes the payment, the subscription and the audit row in
// one transaction. MongoDB only supports transactions on a replica set or a
// sharded cluster (Atlas always is one). A standalone server would fail on the
// very first real webhook, so detect it at boot instead.
async function assert_transactions_supported() {
    const info = await mongoose.connection.db.admin().command({ hello: 1 });

    const supported = Boolean(info.setName) || info.msg === "isdbgrid";

    if (!supported) {
        throw new Error(
            "MongoDB must run as a replica set (or Atlas) because payments use transactions"
        );
    }
}

// Mongoose builds indexes in the background after connecting. The payment
// rules depend on UNIQUE indexes (one open attempt per student/course, one
// transaction per payment, webhook idempotency). Wait for them before the API
// accepts traffic so a request can never race an index that does not exist yet.
async function ensure_critical_indexes() {
    const Exam = require("../models/exam");
    const Payment = require("../models/payment");
    const Subscription = require("../models/subscription");
    const PaymentWebhookEvent = require("../models/payment_webhook_event");
    const JobLock = require("../models/job_lock");

    await Promise.all([
        // Build the unique lesson index before accepting API traffic.
        Exam.init(),
        Payment.init(),
        Subscription.init(),
        PaymentWebhookEvent.init(),
        JobLock.init()
    ]);
}

module.exports = connect_DB;
module.exports.assert_transactions_supported = assert_transactions_supported;
module.exports.ensure_critical_indexes = ensure_critical_indexes;

const mongoose = require("mongoose");

// Append-only audit trail of every signed Kashier webhook we received.
// It also provides database-level idempotency: one row per
// (event, transaction_id, status).
const payment_webhook_event_schema = new mongoose.Schema({
    provider: {
        type: String,
        enum: ["kashier"],
        default: "kashier",
        required: true
    },
    event: { type: String, required: true, trim: true, maxlength: 40 },
    transaction_id: { type: String, required: true, trim: true, maxlength: 120 },
    status: { type: String, required: true, trim: true, maxlength: 20 },
    merchant_order_id: { type: String, trim: true, maxlength: 120, default: null },
    kashier_order_id: { type: String, trim: true, maxlength: 120, default: null },
    payment: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "Payment",
        default: null
    },
    amount: { type: Number, default: null },
    currency: { type: String, trim: true, maxlength: 10, default: null },
    response_code: { type: String, trim: true, maxlength: 60, default: null },
    // applied | ignored | mismatch | rejected | refund_applied | review
    result: { type: String, required: true, trim: true, maxlength: 40 },
    result_detail: { type: String, trim: true, maxlength: 250, default: null },
    received_at: { type: Date, default: Date.now }
}, {
    collection: "payment_webhook_events",
    versionKey: false
});

payment_webhook_event_schema.index(
    { event: 1, transaction_id: 1, status: 1 },
    { unique: true }
);
payment_webhook_event_schema.index({ merchant_order_id: 1, received_at: -1 });

module.exports = mongoose.model("PaymentWebhookEvent", payment_webhook_event_schema);

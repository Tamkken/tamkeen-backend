const mongoose = require("mongoose");

const payment_schema = new mongoose.Schema({
    student: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "User",
        required: true
    },
    course: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "Course",
        required: true
    },
    provider: {
        type: String,
        enum: ["kashier"],
        default: "kashier",
        required: true
    },
    amount: {
        type: Number,
        required: true,
        min: 1,
        validate: {
            validator: Number.isSafeInteger,
            message: "Payment amount must be a positive whole number"
        }
    },
    // Snapshot the course policy when checkout is created. Changing the
    // course later must not silently change the terms of an existing checkout.
    // null (or a missing value on legacy payments) means lifetime access.
    access_duration_days: {
        type: Number,
        default: null,
        min: 1,
        max: 36500,
        validate: {
            validator: (duration) =>
                duration === null ||
                (Number.isSafeInteger(duration) && duration >= 1 && duration <= 36500),
            message: "Payment access duration must be a whole number between 1 and 36500 days"
        }
    },
    currency: {
        type: String,
        enum: ["EGP"],
        default: "EGP",
        required: true
    },
    // refunded     = the whole amount was returned to the student (access revoked).
    // succeeded + refunded_amount > 0 = partial refund (access kept, needs review).
    status: {
        type: String,
        enum: ["pending", "succeeded", "failed", "expired", "refunded"],
        default: "pending",
        required: true
    },
    merchant_order_id: {
        type: String,
        required: true,
        trim: true,
        unique: true
    },
    provider_session_id: {
        type: String,
        trim: true
    },
    // Kashier's own order id (needed for refunds/voids from the dashboard or API).
    provider_order_id: {
        type: String,
        trim: true,
        default: null
    },
    checkout_url: {
        type: String,
        trim: true,
        default: null,
        select: false
    },
    provider_transaction_id: {
        type: String,
        trim: true
    },
    payment_method: {
        type: String,
        trim: true,
        default: null
    },
    processed_webhook_events: {
        type: [String],
        default: [],
        select: false
    },
    failure_reason: {
        type: String,
        trim: true,
        maxlength: 250,
        default: null,
        select: false
    },
    refunded_amount: {
        type: Number,
        min: 0,
        default: 0
    },
    refunded_at: {
        type: Date,
        default: null
    },
    // Raised when money may have moved without a matching access change
    // (duplicate purchase, mismatch, partial refund, stuck order...).
    // Support/admin should list: { review_required: true }.
    review_required: {
        type: Boolean,
        default: false
    },
    review_reason: {
        type: String,
        trim: true,
        maxlength: 250,
        default: null,
        select: false
    },
    // Filled when an admin closes a review item (who, when, and why).
    review_resolved_at: {
        type: Date,
        default: null
    },
    review_resolved_by: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "User",
        default: null,
        select: false
    },
    review_note: {
        type: String,
        trim: true,
        maxlength: 250,
        default: null,
        select: false
    },
    last_reconciled_at: {
        type: Date,
        default: null
    },
    expires_at: {
        type: Date,
        required: true
    },
    paid_at: {
        type: Date,
        default: null
    },
    failed_at: {
        type: Date,
        default: null
    }
}, {
    timestamps: true,
    collection: "payments"
});

payment_schema.index({ student: 1, createdAt: -1 });
payment_schema.index({ course: 1, createdAt: -1 });

payment_schema.index(
    { provider_session_id: 1 },
    { unique: true, sparse: true }
);

payment_schema.index(
    { provider_transaction_id: 1 },
    { unique: true, sparse: true }
);

// Only one open attempt per student/course.
payment_schema.index(
    { student: 1, course: 1 },
    {
        unique: true,
        partialFilterExpression: { status: "pending" }
    }
);

// Supports the pending/expired sweeper and the support review queue.
payment_schema.index({ status: 1, expires_at: 1 });
payment_schema.index(
    { review_required: 1, createdAt: -1 },
    { partialFilterExpression: { review_required: true } }
);

const Payment = mongoose.model("Payment", payment_schema);

module.exports = Payment;

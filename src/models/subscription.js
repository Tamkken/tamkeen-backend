const mongoose = require("mongoose");

const subscription_schema = new mongoose.Schema({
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
    payment: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "Payment",
        required: true
    },
    price_paid: {
        type: Number,
        required: true,
        min: 1,
        validate: {
            validator: Number.isSafeInteger,
            message: "Paid price must be a positive whole number"
        }
    },
    // null means lifetime access. Existing subscriptions without this field
    // remain valid lifetime subscriptions for backward compatibility.
    expires_at: {
        type: Date,
        default: null
    },
    // "revoked" = the payment behind it was refunded/voided/reversed.
    status: {
        type: String,
        enum: ["active", "revoked"],
        default: "active",
        required: true
    },
    revoked_at: {
        type: Date,
        default: null
    },
    revoked_reason: {
        type: String,
        trim: true,
        maxlength: 250,
        default: null
    }
}, {
    timestamps: true,
    collection: "subscriptions"
});

subscription_schema.index(
    { student: 1, course: 1 },
    { unique: true }
);

const Subscription = mongoose.model("Subscription", subscription_schema);

module.exports = Subscription;

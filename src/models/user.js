
const mongoose = require("mongoose");

const user_schema = new mongoose.Schema({
    name: {
        type: String,
        required: true,
        trim: true,
        minlength: 2,
        maxlength: 100
    },
    email: {
        type: String,
        required: true,
        unique: true,
        lowercase: true,
        trim: true,
        maxlength: 254
    },
    password_hash: {
        type: String,
        required: true,
        select: false
    },
    role: {
        type: String,
        enum: ["student", "teacher", "admin"],
        required: true
    },
    account_status: {
        type: String,
        enum: ["active", "suspended"],
        default: "active",
        required: true
    },
    approval_status: {
        type: String,
        enum: ["not_required", "pending", "approved", "rejected"],
        default: "not_required",
        required: true
    },
    rejection_reason: {
        type: String,
        trim: true,
        maxlength: 500,
        default: null
    },
    token_version: {
        type: Number,
        default: 0,
        min: 0,
        required: true,
        select: false
    },
    refresh_token_hash: {
        type: String,
        select: false
    },
    refresh_token_expires_at: {
        type: Date,
        select: false
    }
}, {
    timestamps: true,
    toJSON: {
        transform: (doc, returned_object) => {
            delete returned_object.password_hash;
            delete returned_object.token_version;
            delete returned_object.refresh_token_hash;
            delete returned_object.refresh_token_expires_at;
            delete returned_object.__v;

            return returned_object;
        }
    }
});

user_schema.index(
    { refresh_token_hash: 1 },
    { unique: true, sparse: true }
);
user_schema.index(
    { createdAt: -1, _id: -1 }
);

const User = mongoose.model("User", user_schema);

module.exports = User;

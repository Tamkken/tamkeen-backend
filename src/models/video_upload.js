const mongoose = require("mongoose");

const video_upload_schema = new mongoose.Schema({
    teacher: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "User",
        required: true,
        index: true
    },
    course: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "Course",
        required: true,
        index: true
    },
    video_provider: {
        type: String,
        enum: ["bunny_stream"],
        default: "bunny_stream",
        required: true
    },
    video_asset_id: {
        type: String,
        required: true,
        trim: true,
        maxlength: 100
    },
    title: {
        type: String,
        required: true,
        trim: true,
        minlength: 2,
        maxlength: 150
    },
    upload_status: {
        type: String,
        enum: ["created", "uploaded", "attached", "failed"],
        default: "created",
        required: true
    },
    provider_status: {
        type: Number,
        default: 0
    },
    storage_size: {
        type: Number,
        default: 0,
        min: 0
    },
    lesson: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "Lesson",
        default: null
    },
    upload_expires_at: {
        type: Date,
        required: true
    },
    uploaded_at: {
        type: Date,
        default: null
    }
}, {
    timestamps: true,
    collection: "video_uploads",
    toJSON: {
        transform: (doc, returned_object) => {
            delete returned_object.__v;
            return returned_object;
        }
    }
});

video_upload_schema.index(
    { video_provider: 1, video_asset_id: 1 },
    { unique: true }
);

video_upload_schema.index({ teacher: 1, course: 1, upload_status: 1 });

module.exports = mongoose.model("VideoUpload", video_upload_schema);

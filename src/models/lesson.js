
const mongoose = require("mongoose");

const lesson_schema = new mongoose.Schema({
    course: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "Course",
        required: true
    },
    title: {
        type: String,
        required: true,
        trim: true,
        minlength: 2,
        maxlength: 150
    },
    description: {
        type: String,
        trim: true,
        maxlength: 2000,
        default: ""
    },
    order: {
        type: Number,
        required: true,
        min: 1,
        validate: {
            validator: Number.isSafeInteger,
            message: "Lesson order must be a positive safe integer"
        }
    },
    video_provider: {
        type: String,
        required: true,
        trim: true,
        lowercase: true,
        enum: ["bunny_stream"]
    },
    video_asset_id: {
        type: String,
        required: true,
        trim: true,
        minlength: 1,
        maxlength: 250
    },
    is_archived: {
        type: Boolean,
        default: false,
        required: true
    }
}, {
    timestamps: true,
    collection: "lessons",
    toJSON: {
        transform: (doc, returned_object) => {
            delete returned_object.__v;
            return returned_object;
        }
    }
});

// يمنع استخدام نفس الترتيب مرتين داخل الكورس، حتى مع الدروس المؤرشفة.
lesson_schema.index(
    { course: 1, order: 1 },
    {
        unique: true,
        name: "unique_lesson_order_per_course"
    }
);

// يخدم عرض الدروس النشطة مرتبة داخل الكورس.
lesson_schema.index(
    { course: 1, is_archived: 1, order: 1 },
    {
        name: "course_archived_order_index"
    }
);

const Lesson = mongoose.model("Lesson", lesson_schema);

module.exports = Lesson;

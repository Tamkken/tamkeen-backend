const mongoose = require("mongoose");

const exam_attempt_answer_schema = new mongoose.Schema({
    question_id: {
        type: mongoose.Schema.Types.ObjectId,
        required: true
    },
    answer: {
        type: mongoose.Schema.Types.Mixed,
        required: true
    }
}, {
    _id: false
});

const exam_attempt_schema = new mongoose.Schema({
    student: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "User",
        required: true
    },
    exam: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "Exam",
        required: true
    },
    course: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "Course",
        required: true
    },
    lesson: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "Lesson",
        required: true
    },
    answers: {
        type: [exam_attempt_answer_schema],
        default: []
    },
    score: {
        type: Number,
        default: 0,
        min: 0,
        required: true
    },
    total_points: {
        type: Number,
        required: true,
        min: 1
    },
    started_at: {
        type: Date,
        required: true
    },
    expires_at: {
        type: Date,
        required: true
    },
    submitted_at: {
        type: Date,
        default: null
    },
    status: {
        type: String,
        enum: ["in_progress", "submitted", "expired"],
        default: "in_progress",
        required: true
    },
    correct_answers_count: {
        type: Number,
        default: 0,
        min: 0,
        required: true
    }
}, {
    timestamps: true,
    collection: "exam_attempts",
    toJSON: {
        transform: (doc, returned_object) => {
            delete returned_object.__v;
            return returned_object;
        }
    }
});

// A student may have many submitted attempts, but only one active attempt
// for the same exam at a time (including multiple tabs/devices).
exam_attempt_schema.index(
    { student: 1, exam: 1 },
    {
        unique: true,
        partialFilterExpression: { status: "in_progress" },
        name: "one_active_attempt_per_student_exam"
    }
);

exam_attempt_schema.index(
    { exam: 1, submitted_at: -1 },
    { name: "exam_attempt_results" }
);

exam_attempt_schema.index(
    { student: 1, createdAt: -1 },
    { name: "student_exam_attempts_created" }
);

const ExamAttempt = mongoose.model("ExamAttempt", exam_attempt_schema);

module.exports = ExamAttempt;

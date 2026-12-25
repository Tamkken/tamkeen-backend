const mongoose = require("mongoose");

const exam_question_schema = new mongoose.Schema({
    type: {
        type: String,
        required: true,
        enum: ["multiple_choice", "true_false"]
    },
    question_text: {
        type: String,
        required: true,
        trim: true,
        minlength: 5,
        maxlength: 1000
    },
    // Multiple-choice questions use an array of options. True/false
    // questions keep this array empty and use a boolean correct_answer.
    options: {
        type: [String],
        default: [],
        validate: {
            validator: function (options) {
                if (this.type === "multiple_choice") {
                    return Array.isArray(options) &&
                        options.length >= 2 &&
                        options.length <= 6 &&
                        options.every((option) =>
                            typeof option === "string" &&
                            option.trim().length >= 1 &&
                            option.trim().length <= 300
                        );
                }

                return Array.isArray(options) && options.length === 0;
            },
            message: "Question options do not match the question type"
        }
    },
    // For multiple_choice this is the zero-based option index.
    // For true_false this is a boolean. Student-facing APIs must omit it.
    correct_answer: {
        type: mongoose.Schema.Types.Mixed,
        required: true,
        validate: {
            validator: function (answer) {
                if (this.type === "multiple_choice") {
                    return Number.isSafeInteger(answer) &&
                        answer >= 0 &&
                        Array.isArray(this.options) &&
                        answer < this.options.length;
                }

                if (this.type === "true_false") {
                    return typeof answer === "boolean";
                }

                return false;
            },
            message: "Correct answer does not match the question type"
        }
    },
    points: {
        type: Number,
        required: true,
        min: 1,
        max: 100,
        validate: {
            validator: Number.isSafeInteger,
            message: "Question points must be a positive whole number"
        }
    }
});

const exam_schema = new mongoose.Schema({
    teacher: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "User",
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
    duration_minutes: {
        type: Number,
        required: true,
        default: 30,
        min: 1,
        max: 180,
        validate: {
            validator: Number.isSafeInteger,
            message: "Exam duration must be a positive whole number"
        }
    },
    questions: {
        type: [exam_question_schema],
        required: true,
        validate: {
            validator: (questions) =>
                Array.isArray(questions) &&
                questions.length >= 1 &&
                questions.length <= 100,
            message: "An exam must contain between 1 and 100 questions"
        }
    },
    total_points: {
        type: Number,
        required: true,
        min: 1,
        validate: {
            validator: Number.isSafeInteger,
            message: "Exam total points must be a positive whole number"
        }
    },
    is_published: {
        type: Boolean,
        default: true,
        required: true
    }
}, {
    timestamps: true,
    collection: "exams",
    toJSON: {
        transform: (doc, returned_object) => {
            delete returned_object.__v;
            return returned_object;
        }
    }
});

// A lesson can have only one exam, regardless of publication status.
// This database-level unique index also protects against concurrent requests.
exam_schema.index(
    { lesson: 1 },
    { unique: true, name: "unique_exam_per_lesson" }
);

// Supports listing published exams for one lesson.
exam_schema.index(
    { lesson: 1, is_published: 1, createdAt: -1 },
    { name: "lesson_published_exams_created" }
);

// Supports course-level exam queries and subscription checks in later APIs.
exam_schema.index(
    { course: 1, is_published: 1, createdAt: -1 },
    { name: "course_published_exams_created" }
);

const Exam = mongoose.model("Exam", exam_schema);

module.exports = Exam;

const mongoose = require("mongoose");

const course_schema = new mongoose.Schema({
    teacher: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "User",
        required: true
    },
    class: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "Class",
        required: true
    },
    // The subject is an embedded document inside Class, so it does not need a ref.
    subject_id: {
        type: mongoose.Schema.Types.ObjectId,
        required: true
    },
    title: {
        type: String,
        required: true,
        trim: true,
        minlength: 3,
        maxlength: 150
    },
    description: {
        type: String,
        required: true,
        trim: true,
        minlength: 2,
        maxlength: 5000
    },
    term: {
        type: String,
        trim: true,
        maxlength: 50,
        default: null
    },
    academic_year: {
        type: String,
        trim: true,
        maxlength: 20,
        default: null
    },
    price: {
        type: Number,
        required: true,
        min: 1,
        validate: {
            validator: (price) => Number.isSafeInteger(price) && price > 0,
            message: "Course price must be a positive whole number in EGP"
        }
    },
    // null means students keep access for life; otherwise access lasts this
    // many days from the successful payment date.
    access_duration_days: {
        type: Number,
        default: null,
        min: 1,
        max: 36500,
        validate: {
            validator: (duration) =>
                duration === null ||
                (Number.isSafeInteger(duration) && duration >= 1 && duration <= 36500),
            message: "Course access duration must be a whole number between 1 and 36500 days"
        }
    },
    is_active: {
        type: Boolean,
        default: true,
        required: true
    }
}, {
    timestamps: true,
    collection: "courses",
    toJSON: {
        transform: (doc, returned_object) => {
            delete returned_object.__v;
            return returned_object;
        }
    }
});

// Supports a teacher's course list, ordered newest first with a stable tie-breaker.
course_schema.index(
    {
        teacher: 1,
        createdAt: -1,
        _id: -1
    },
    {
        name: "teacher_courses_created"
    }
);

// Supports filtering by class/subject/status and then ordering the matching courses.
course_schema.index(
    {
        class: 1,
        subject_id: 1,
        is_active: 1,
        createdAt: -1,
        _id: -1
    },
    {
        name: "class_subject_active_created"
    }
);

// Supports the admin's unfiltered newest-first course list.
course_schema.index(
    {
        createdAt: -1,
        _id: -1
    },
    {
        name: "all_courses_created"
    }
);

// Supports public active-course lists and deterministic newest-first pagination.
course_schema.index(
    {
        is_active: 1,
        createdAt: -1,
        _id: -1
    },
    {
        name: "active_courses_created"
    }
);

const Course = mongoose.model("Course", course_schema);

module.exports = Course;

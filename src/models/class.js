const mongoose = require("mongoose");

const subject_schema = new mongoose.Schema({
    name: {
        type: String,
        required: true,
        trim: true,
        minlength: 2,
        maxlength: 100
    },
    is_active: {
        type: Boolean,
        default: true,
        required: true
    }
}, {
    _id: true,
    id: false
});

const class_schema = new mongoose.Schema({
    name: {
        type: String,
        required: true,
        trim: true,
        minlength: 2,
        maxlength: 100
    },
    education_stage: {
        type: String,
        enum: ["primary", "preparatory", "secondary"],
        required: true
    },
    subjects: {
        type: [subject_schema],
        default: [],
        validate: {
            validator: (subjects) => subjects.length <= 20,
            message: "A class cannot have more than 20 subjects"
        }
    },
    is_active: {
        type: Boolean,
        default: true,
        required: true
    }
}, {
    timestamps: true,
    collection: "classes",
    toJSON: {
        transform: (doc, returned_object) => {
            delete returned_object.__v;
            return returned_object;
        }
    }
});

class_schema.index(
    {
        education_stage: 1,
        name: 1
    },
    {
        unique: true,
        name: "unique_class_per_stage"
    }
);

// Supports lookups that only expose courses belonging to active classes
// and active embedded subjects.
class_schema.index(
    {
        is_active: 1,
        "subjects.is_active": 1,
        "subjects._id": 1
    },
    {
        name: "active_class_subject_lookup"
    }
);

const Class = mongoose.model("Class", class_schema);

module.exports = Class;

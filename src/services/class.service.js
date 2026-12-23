const Class = require("../models/class");
const AppError = require("../utils/AppError");

function format_class_for_public(class_data) {
    const returned_class = class_data.toObject ? class_data.toObject() : class_data;

    const subjects = Array.isArray(returned_class.subjects)
        ? returned_class.subjects
        : [];

    returned_class.subjects = subjects.filter(
        (subject) => subject.is_active
    );

    delete returned_class.__v;

    return returned_class;
}

async function get_all_classes_service(education_stage) {
    const filters = {
        is_active: true,
        subjects: {
            $elemMatch: {
                is_active: true
            }
        }
    };

    if (education_stage) {
        filters.education_stage = education_stage;
    }

    const classes = await Class.find(filters)
        .sort({ education_stage: 1, name: 1 })
        .lean();

    return classes.map((class_data) => {
        const subjects = Array.isArray(class_data.subjects)
            ? class_data.subjects
            : [];

        class_data.subjects = subjects.filter(
            (subject) => subject.is_active
        );

        delete class_data.__v;

        return class_data;
    });
}

async function get_all_classes_admin_service(filters = {}) {
    const classes = await Class.find(filters)
        .sort({ education_stage: 1, name: 1 })
        .lean(); //! I suggest that we let him keep answering the pages, I mean, and so on, using next, page, skip. I don't see what this method is. Will it save and speed up the site or will it exhaust resources?

    return classes.map((class_data) => {
        delete class_data.__v;
        return class_data;
    });
}

async function get_class_by_id_service(class_id) {
    const class_data = await Class.findOne({
        _id: class_id,
        is_active: true,
        subjects: {
            $elemMatch: {
                is_active: true
            }
        }
    }).lean();//! I suggest adding .lean() function

    if (!class_data) {
        throw AppError("Class not found", 404);
    }

    return format_class_for_public(class_data);
}

async function create_class_service(class_data) {

    const new_class = new Class({
        name: class_data.name,
        education_stage: class_data.education_stage,
        subjects: (class_data.subjects || []).map((subject) => ({
            name: subject.name,
            is_active: true
        }))
    });

    try {
        await new_class.save();
    } catch (error) {
        if (error.code === 11000) {
            throw AppError("This class already exists in this education stage", 409);
        }

        throw error;
    }

    return new_class;
}

async function update_class_service(class_id, class_data) {
    const class_document = await Class.findById(class_id);

    if (!class_document) {
        throw AppError("Class not found", 404);
    }

    if (class_data.name !== undefined) {
        class_document.name = class_data.name;
    }

    if (class_data.education_stage !== undefined) {
        class_document.education_stage = class_data.education_stage;
    }

    try {
        await class_document.save();
    } catch (error) {
        if (error.code === 11000) {
            throw AppError("This class already exists in this education stage", 409);
        }

        throw error;
    }

    return class_document;
}

async function update_class_status_service(class_id, current_status, new_status) {
    const updated_class = await Class.findOneAndUpdate(
        {
            _id: class_id,
            is_active: current_status
        },
        {
            $set: {
                is_active: new_status
            }
        },
        {
            returnDocument: "after",
            runValidators: true
        }
    );

    if (updated_class) {
        return updated_class;
    }

    const existing_class = await Class.findById(class_id).select("is_active");

    if (!existing_class) {
        throw AppError("Class not found", 404);
    }

    throw AppError(`Class is already ${existing_class.is_active ? "active" : "inactive"}`, 409);
}

async function deactivate_class_service(class_id) {
    return await update_class_status_service(class_id, true, false);
}

async function activate_class_service(class_id) {
    return await update_class_status_service(class_id, false, true);
}

async function add_subject_service(class_id, subject_name) {
    const clean_subject_name = subject_name.trim();
    const normalized_name = clean_subject_name.toLowerCase();

    const updated_class = await Class.findOneAndUpdate(
        {
            _id: class_id,
            $expr: {
                $and: [
                    {
                        $lt: [
                            { $size: { $ifNull: ["$subjects", []] } },
                            20
                        ]
                    },
                    {
                        $not: [
                            {
                                $in: [
                                    normalized_name,
                                    {
                                        $map: {
                                            input: { $ifNull: ["$subjects", []] },
                                            as: "subject",
                                            in: {
                                                $toLower: {
                                                    $trim: {
                                                        input: {
                                                            $ifNull: ["$$subject.name", ""]
                                                        }
                                                    }
                                                }
                                            }
                                        }
                                    }
                                ]
                            }
                        ]
                    }
                ]
            }
        },
        {
            $push: {
                subjects: {
                    name: clean_subject_name,
                    is_active: true
                }
            }
        },
        {
            returnDocument: "after",
            runValidators: true
        }
    );

    if (updated_class) {
        return updated_class;
    }

    const class_document = await Class.findById(class_id)
        .select("subjects")
        .lean();

    if (!class_document) {
        throw AppError("Class not found", 404);
    }

    const subjects = Array.isArray(class_document.subjects)
        ? class_document.subjects
        : [];

    if (subjects.length >= 20) {
        throw AppError("A class cannot have more than 20 subjects", 409);
    }

    const existing_subject = subjects.some(
        (subject) =>
            subject.name.trim().toLowerCase() === normalized_name
    );

    if (existing_subject) {
        throw AppError("This subject already exists in this class", 409);
    }

    throw AppError("Unable to add subject. Please try again", 409);
}

async function update_subject_service(class_id, subject_id, subject_name) {
    const clean_subject_name = subject_name.trim();
    const normalized_name = clean_subject_name.toLowerCase();
    const normalized_subject_id = String(subject_id).toLowerCase();

    const updated_class = await Class.findOneAndUpdate(
        {
            _id: class_id,
            subjects: {
                $elemMatch: {
                    _id: subject_id
                }
            },
            $expr: {
                $not: [
                    {
                        $in: [
                            { $literal: normalized_name },
                            {
                                $map: {
                                    input: {
                                        $filter: {
                                            input: { $ifNull: ["$subjects", []] },
                                            as: "existing_subject",
                                            cond: {
                                                $ne: [
                                                    {
                                                        $toString: "$$existing_subject._id"
                                                    },
                                                    { $literal: normalized_subject_id }
                                                ]
                                            }
                                        }
                                    },
                                    as: "existing_subject",
                                    in: {
                                        $toLower: {
                                            $trim: {
                                                input: {
                                                    $ifNull: ["$$existing_subject.name", ""]
                                                }
                                            }
                                        }
                                    }
                                }
                            }
                        ]
                    }
                ]
            }
        },
        {
            $set: {
                "subjects.$.name": clean_subject_name
            }
        },
        {
            returnDocument: "after",
            runValidators: true
        }
    );

    if (updated_class) {
        return updated_class;
    }

    const class_document = await Class.findById(class_id)
        .select("subjects")
        .lean();

    if (!class_document) {
        throw AppError("Class not found", 404);
    }

    const subjects = Array.isArray(class_document.subjects)
        ? class_document.subjects
        : [];

    const subject = subjects.find(
        (existing_subject) =>
            existing_subject._id.toString().toLowerCase() === normalized_subject_id
    );

    if (!subject) {
        throw AppError("Subject not found in this class", 404);
    }

    const duplicate_subject = subjects.some(
        (existing_subject) =>
            existing_subject._id.toString().toLowerCase() !== normalized_subject_id &&
            existing_subject.name.trim().toLowerCase() === normalized_name
    );

    if (duplicate_subject) {
        throw AppError("This subject already exists in this class", 409);
    }

    throw AppError("Unable to update subject", 409);
}

async function update_subject_status_service(class_id, subject_id, current_status, new_status) {
    const updated_class = await Class.findOneAndUpdate(
        {
            _id: class_id,
            subjects: {
                $elemMatch: {
                    _id: subject_id,
                    is_active: current_status
                }
            }
        },
        {
            $set: {
                "subjects.$.is_active": new_status
            }
        },
        {
            returnDocument: "after",
            runValidators: true
        }
    );

    if (updated_class) {
        return updated_class;
    }

    const class_document = await Class.findById(class_id);

    if (!class_document) {
        throw AppError("Class not found", 404);
    }

    const subject = class_document.subjects.id(subject_id);

    if (!subject) {
        throw AppError("Subject not found in this class", 404);
    }

    throw AppError(`Subject is already ${subject.is_active ? "active" : "inactive"}`, 409);
}

async function deactivate_subject_service(class_id, subject_id) {
    return await update_subject_status_service(class_id, subject_id, true, false);
}

async function activate_subject_service(class_id, subject_id) {
    return await update_subject_status_service(class_id, subject_id, false, true);
}

module.exports = {
    get_all_classes_service,
    get_all_classes_admin_service,
    get_class_by_id_service,
    create_class_service,
    update_class_service,
    deactivate_class_service,
    activate_class_service,
    add_subject_service,
    update_subject_service,
    deactivate_subject_service,
    activate_subject_service
};
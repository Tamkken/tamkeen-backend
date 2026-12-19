const AppError = require("../utils/AppError");

const allowed_education_stages = [
    "primary",
    "preparatory",
    "secondary"
];

function has_unallowed_fields(data, allowed_fields) {
    return Object.keys(data).some(
        (field_name) => !allowed_fields.includes(field_name)
    );
}

function validate_request_body(req, allowed_fields) {
    if (!req.body || typeof req.body !== "object" || Array.isArray(req.body)) {
        return AppError("Request body must be a JSON object", 400);
    }

    if (has_unallowed_fields(req.body, allowed_fields)) {
        return AppError("Request contains unsupported fields", 400);
    }

    return null;
}

function validate_subject_name(name) {
    if (
        typeof name !== "string" ||
        name.trim().length < 2 ||
        name.trim().length > 100
    ) {
        return AppError("Subject name must be between 2 and 100 characters", 400);
    }

    return null;
}

const validate_class_id_param = (req, res, next) => {
    if (
        typeof req.params.id !== "string" ||
        !/^[a-fA-F0-9]{24}$/.test(req.params.id)
    ) {
        return next(AppError("Invalid class ID", 400));
    }

    return next();
};

const validate_class_and_subject_ids = (req, res, next) => {
    if (
        typeof req.params.id !== "string" ||
        !/^[a-fA-F0-9]{24}$/.test(req.params.id)
    ) {
        return next(AppError("Invalid class ID", 400));
    }

    if (
        typeof req.params.subject_id !== "string" ||
        !/^[a-fA-F0-9]{24}$/.test(req.params.subject_id)
    ) {
        return next(AppError("Invalid subject ID", 400));
    }

    return next();
};

const validate_create_class = (req, res, next) => {
    const body_error = validate_request_body(
        req,
        ["name", "education_stage", "subjects"]
    );

    if (body_error) {
        return next(body_error);
    }

    if (
        typeof req.body.name !== "string" ||
        req.body.name.trim().length < 2 ||
        req.body.name.trim().length > 100
    ) {
        return next(AppError("Class name must be between 2 and 100 characters", 400));
    }

    if (!allowed_education_stages.includes(req.body.education_stage)) {
        return next(AppError("Invalid education stage", 400));
    }

    if (req.body.subjects !== undefined) {
        if (!Array.isArray(req.body.subjects) || req.body.subjects.length > 20) {
            return next(AppError("Subjects must be an array with no more than 20 items", 400));
        }

        const subject_names = [];

        for (const subject of req.body.subjects) {
            if (
                !subject ||
                typeof subject !== "object" ||
                Array.isArray(subject) ||
                has_unallowed_fields(subject, ["name"])
            ) {
                return next(AppError("Each subject must contain only a name", 400));
            }

            const name_error = validate_subject_name(subject.name);

            if (name_error) {
                return next(name_error);
            }

            const subject_name = subject.name.trim();
            const normalized_name = subject_name.toLowerCase();

            if (subject_names.includes(normalized_name)) {
                return next(AppError("Duplicate subjects are not allowed", 400));
            }

            subject_names.push(normalized_name);
            subject.name = subject_name;
        }
    }

    req.body.name = req.body.name.trim();

    return next();
};

const validate_update_class = (req, res, next) => {
    const body_error = validate_request_body(
        req,
        ["name", "education_stage"]
    );

    if (body_error) {
        return next(body_error);
    }

    const has_name = req.body.name !== undefined;
    const has_education_stage = req.body.education_stage !== undefined;

    if (!has_name && !has_education_stage) {
        return next(AppError("At least one class field must be provided", 400));
    }

    if (
        has_name &&
        (typeof req.body.name !== "string" ||
            req.body.name.trim().length < 2 ||
            req.body.name.trim().length > 100)
    ) {
        return next(AppError("Class name must be between 2 and 100 characters", 400));
    }

    if (
        has_education_stage &&
        !allowed_education_stages.includes(req.body.education_stage)
    ) {
        return next(AppError("Invalid education stage", 400));
    }

    if (has_name) {
        req.body.name = req.body.name.trim();
    }

    return next();
};

const validate_add_subject = (req, res, next) => {
    const body_error = validate_request_body(req, ["name"]);

    if (body_error) {
        return next(body_error);
    }

    const name_error = validate_subject_name(req.body.name);

    if (name_error) {
        return next(name_error);
    }

    req.body.name = req.body.name.trim();

    return next();
};

const validate_update_subject = (req, res, next) => {
    return validate_add_subject(req, res, next);
};

const validate_get_all_classes = (req, res, next) => {
    if (has_unallowed_fields(req.query, ["education_stage"])) {
        return next(AppError("Request contains unsupported query parameters", 400));
    }

    if (req.query.education_stage !== undefined) {
        if (
            typeof req.query.education_stage !== "string" ||
            !allowed_education_stages.includes(req.query.education_stage)
        ) {
            return next(AppError("Invalid education stage filter", 400));
        }
    }

    req.class_filters = {
        education_stage: req.query.education_stage
    };

    return next();
};

const validate_get_all_classes_admin = (req, res, next) => {
    if (has_unallowed_fields(req.query, ["education_stage", "is_active"])) {
        return next(AppError("Request contains unsupported query parameters", 400));
    }

    const filters = {};

    if (req.query.education_stage !== undefined) {
        if (
            typeof req.query.education_stage !== "string" ||
            !allowed_education_stages.includes(req.query.education_stage)
        ) {
            return next(AppError("Invalid education stage filter", 400));
        }

        filters.education_stage = req.query.education_stage;
    }

    if (req.query.is_active !== undefined) {
        if (req.query.is_active === "true") {
            filters.is_active = true;
        } else if (req.query.is_active === "false") {
            filters.is_active = false;
        } else {
            return next(AppError("is_active must be true or false", 400));
        }
    }

    req.class_filters = filters;

    return next();
};

module.exports = {
    validate_class_id_param,
    validate_class_and_subject_ids,
    validate_create_class,
    validate_update_class,
    validate_add_subject,
    validate_update_subject,
    validate_get_all_classes,
    validate_get_all_classes_admin
};
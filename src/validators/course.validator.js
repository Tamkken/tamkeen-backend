
const AppError = require("../utils/AppError");

const allowed_update_fields = [
    "title",
    "description",
    "class_id",
    "subject_id",
    "term",
    "academic_year",
    "price",
    "access_duration_days"
];

const MAX_ACCESS_DURATION_DAYS = 36500;

function has_unallowed_fields(data, allowed_fields) {
    return Object.keys(data).some(
        (field_name) => !allowed_fields.includes(field_name)
    );
}

function is_valid_object_id(value) {
    return typeof value === "string" && /^[a-fA-F0-9]{24}$/.test(value);
}

function validate_title(title) {
    if (
        typeof title !== "string" ||
        title.trim().length < 3 ||
        title.trim().length > 150
    ) {
        return AppError("Course title must be between 3 and 150 characters", 400);
    }

    return null;
}

function validate_description(description) {
    if (
        typeof description !== "string" ||
        description.trim().length < 2 ||
        description.trim().length > 5000
    ) {
        return AppError("Course description must be between 2 and 5000 characters", 400);
    }

    return null;
}

function validate_price(price) {
    if (!Number.isSafeInteger(price) || price <= 0) {
        return AppError("Course price must be a positive whole number in EGP", 400);
    }

    return null;
}

function validate_access_duration_days(duration) {
    // null means lifetime access. A finite duration must be a positive
    // whole number; decimals, strings, zero and negative values are rejected.
    if (duration === null) {
        return null;
    }

    if (
        !Number.isSafeInteger(duration) ||
        duration < 1 ||
        duration > MAX_ACCESS_DURATION_DAYS
    ) {
        return AppError(
            `Course access duration must be null for lifetime access or a whole number between 1 and ${MAX_ACCESS_DURATION_DAYS} days`,
            400
        );
    }

    return null;
}

function validate_optional_text(value, field_name, max_length) {
    if (value === null) {
        return null;
    }

    if (
        typeof value !== "string" ||
        value.trim().length === 0 ||
        value.trim().length > max_length
    ) {
        return AppError(`${field_name} must be a non-empty string with a maximum of ${max_length} characters`, 400);
    }

    return null;
}

function validate_course_relationship_ids(body) {
    if (!is_valid_object_id(body.class_id)) {
        return AppError("A valid class_id is required", 400);
    }

    if (!is_valid_object_id(body.subject_id)) {
        return AppError("A valid subject_id is required", 400);
    }

    return null;
}

function validate_pagination(query) {
    if (
        (query.page !== undefined && typeof query.page !== "string") ||
        (query.limit !== undefined && typeof query.limit !== "string")
    ) {
        return AppError("Pagination values must be single values", 400);
    }

    const page = query.page === undefined ? 1 : Number(query.page);
    const limit = query.limit === undefined ? 20 : Number(query.limit);

    if (!Number.isSafeInteger(page) || page < 1) {
        return AppError("Page must be a positive integer", 400);
    }

    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) {
        return AppError("Limit must be between 1 and 100", 400);
    }

    if (!Number.isSafeInteger((page - 1) * limit)) {
        return AppError("Invalid pagination values", 400);
    }

    return { page, limit };
}

const validate_course_id_param = (req, res, next) => {
    if (!is_valid_object_id(req.params.id)) {
        return next(AppError("Invalid course ID", 400));
    }

    return next();
};

const validate_create_course = (req, res, next) => {
    if (!req.body || typeof req.body !== "object" || Array.isArray(req.body)) {
        return next(AppError("Request body must be a JSON object", 400));
    }

    const allowed_fields = [
        "title",
        "description",
        "class_id",
        "subject_id",
        "term",
        "academic_year",
        "price",
        "access_duration_days"
    ];

    if (has_unallowed_fields(req.body, allowed_fields)) {
        return next(AppError("Request contains unsupported fields", 400));
    }

    const title_error = validate_title(req.body.title);

    if (title_error) {
        return next(title_error);
    }

    const description_error = validate_description(req.body.description);

    if (description_error) {
        return next(description_error);
    }

    const relationship_error = validate_course_relationship_ids(req.body);

    if (relationship_error) {
        return next(relationship_error);
    }

    const price_error = validate_price(req.body.price);

    if (price_error) {
        return next(price_error);
    }

    if (req.body.access_duration_days !== undefined) {
        const duration_error = validate_access_duration_days(
            req.body.access_duration_days
        );

        if (duration_error) {
            return next(duration_error);
        }
    }

    if (req.body.term !== undefined) {
        const term_error = validate_optional_text(req.body.term, "Term", 50);

        if (term_error) {
            return next(term_error);
        }
    }

    if (req.body.academic_year !== undefined) {
        const year_error = validate_optional_text(
            req.body.academic_year,
            "Academic year",
            20
        );

        if (year_error) {
            return next(year_error);
        }
    }

    req.body.title = req.body.title.trim();
    req.body.description = req.body.description.trim();

    if (typeof req.body.term === "string") {
        req.body.term = req.body.term.trim();
    }

    if (typeof req.body.academic_year === "string") {
        req.body.academic_year = req.body.academic_year.trim();
    }

    return next();
};

const validate_update_course = (req, res, next) => {
    if (!req.body || typeof req.body !== "object" || Array.isArray(req.body)) {
        return next(AppError("Request body must be a JSON object", 400));
    }

    if (has_unallowed_fields(req.body, allowed_update_fields)) {
        return next(AppError("Request contains unsupported fields", 400));
    }

    const provided_fields = Object.keys(req.body);

    if (provided_fields.length === 0) {
        return next(AppError("At least one course field must be provided", 400));
    }

    if (req.body.title !== undefined) {
        const title_error = validate_title(req.body.title);

        if (title_error) {
            return next(title_error);
        }

        req.body.title = req.body.title.trim();
    }

    if (req.body.description !== undefined) {
        const description_error = validate_description(req.body.description);

        if (description_error) {
            return next(description_error);
        }

        req.body.description = req.body.description.trim();
    }

    const has_class_id = req.body.class_id !== undefined;
    const has_subject_id = req.body.subject_id !== undefined;

    if (has_class_id !== has_subject_id) {
        return next(AppError("class_id and subject_id must be provided together", 400));
    }

    if (has_class_id && has_subject_id) {
        const relationship_error = validate_course_relationship_ids(req.body);

        if (relationship_error) {
            return next(relationship_error);
        }
    }

    if (req.body.price !== undefined) {
        const price_error = validate_price(req.body.price);

        if (price_error) {
            return next(price_error);
        }
    }

    if (req.body.access_duration_days !== undefined) {
        const duration_error = validate_access_duration_days(
            req.body.access_duration_days
        );

        if (duration_error) {
            return next(duration_error);
        }
    }

    if (req.body.term !== undefined) {
        const term_error = validate_optional_text(req.body.term, "Term", 50);

        if (term_error) {
            return next(term_error);
        }

        if (typeof req.body.term === "string") {
            req.body.term = req.body.term.trim();
        }
    }

    if (req.body.academic_year !== undefined) {
        const year_error = validate_optional_text(
            req.body.academic_year,
            "Academic year",
            20
        );

        if (year_error) {
            return next(year_error);
        }

        if (typeof req.body.academic_year === "string") {
            req.body.academic_year = req.body.academic_year.trim();
        }
    }

    return next();
};

const validate_get_courses = (req, res, next) => {
    const allowed_fields = [
        "page",
        "limit",
        "class_id",
        "subject_id",
        "teacher_id"
    ];

    if (has_unallowed_fields(req.query, allowed_fields)) {
        return next(AppError("Request contains unsupported query parameters", 400));
    }

    const pagination = validate_pagination(req.query);

    if (pagination instanceof Error) {
        return next(pagination);
    }

    const has_class_id = req.query.class_id !== undefined;
    const has_subject_id = req.query.subject_id !== undefined;

    // A class-only filter is valid: it returns courses across all active
    // subjects in that class. A subject filter must always belong to a class.
    if (has_subject_id && !has_class_id) {
        return next(AppError("class_id is required when subject_id is provided", 400));
    }

    if (has_class_id && !is_valid_object_id(req.query.class_id)) {
        return next(AppError("Invalid class ID", 400));
    }

    if (has_subject_id && !is_valid_object_id(req.query.subject_id)) {
        return next(AppError("Invalid subject ID", 400));
    }

    if (
        req.query.teacher_id !== undefined &&
        !is_valid_object_id(req.query.teacher_id)
    ) {
        return next(AppError("Invalid teacher ID", 400));
    }

    req.course_filters = {
        ...pagination,
        class_id: req.query.class_id,
        subject_id: req.query.subject_id,
        teacher_id: req.query.teacher_id
    };

    return next();
};

const validate_get_teachers_by_class_subject = (req, res, next) => {
    if (has_unallowed_fields(req.query, ["class_id", "subject_id"])) {
        return next(AppError("Request contains unsupported query parameters", 400));
    }

    if (
        !is_valid_object_id(req.query.class_id) ||
        !is_valid_object_id(req.query.subject_id)
    ) {
        return next(AppError("Valid class_id and subject_id are required", 400));
    }

    req.course_filters = {
        class_id: req.query.class_id,
        subject_id: req.query.subject_id
    };

    return next();
};

const validate_get_admin_courses = (req, res, next) => {
    const allowed_fields = [
        "page",
        "limit",
        "class_id",
        "subject_id",
        "teacher_id",
        "is_active"
    ];

    if (has_unallowed_fields(req.query, allowed_fields)) {
        return next(AppError("Request contains unsupported query parameters", 400));
    }

    const pagination = validate_pagination(req.query);

    if (pagination instanceof Error) {
        return next(pagination);
    }

    const has_class_id = req.query.class_id !== undefined;
    const has_subject_id = req.query.subject_id !== undefined;

    // A class-only filter is valid: it returns courses across all active
    // subjects in that class. A subject filter must always belong to a class.
    if (has_subject_id && !has_class_id) {
        return next(AppError("class_id is required when subject_id is provided", 400));
    }

    if (has_class_id && !is_valid_object_id(req.query.class_id)) {
        return next(AppError("Invalid class ID", 400));
    }

    if (has_subject_id && !is_valid_object_id(req.query.subject_id)) {
        return next(AppError("Invalid subject ID", 400));
    }

    if (
        req.query.teacher_id !== undefined &&
        !is_valid_object_id(req.query.teacher_id)
    ) {
        return next(AppError("Invalid teacher ID", 400));
    }

    let is_active;

    if (req.query.is_active !== undefined) {
        if (req.query.is_active === "true") {
            is_active = true;
        } else if (req.query.is_active === "false") {
            is_active = false;
        } else {
            return next(AppError("is_active must be true or false", 400));
        }
    }

    req.course_filters = {
        ...pagination,
        class_id: req.query.class_id,
        subject_id: req.query.subject_id,
        teacher_id: req.query.teacher_id,
        is_active
    };

    return next();
};

const validate_my_courses_pagination = (req, res, next) => {
    if (has_unallowed_fields(req.query, ["page", "limit"])) {
        return next(AppError("Request contains unsupported query parameters", 400));
    }

    const pagination = validate_pagination(req.query);

    if (pagination instanceof Error) {
        return next(pagination);
    }

    req.pagination = pagination;

    return next();
};

module.exports = {
    validate_course_id_param,
    validate_create_course,
    validate_update_course,
    validate_get_courses,
    validate_get_teachers_by_class_subject,
    validate_get_admin_courses,
    validate_my_courses_pagination
};

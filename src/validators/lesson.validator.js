
const AppError = require("../utils/AppError");

function validate_id(value, field_name) {
    if (
        typeof value !== "string" ||
        !/^[a-fA-F0-9]{24}$/.test(value)
    ) {
        return AppError(`Invalid ${field_name}`, 400);
    }

    return null;
}

function validate_body(req, allowed_fields) {
    if (!req.body || typeof req.body !== "object" || Array.isArray(req.body)) {
        return AppError("Request body must be a JSON object", 400);
    }

    const has_unallowed_fields = Object.keys(req.body).some(
        (field_name) => !allowed_fields.includes(field_name)
    );

    if (has_unallowed_fields) {
        return AppError("Request contains unsupported fields", 400);
    }

    return null;
}

function validate_title(title) {
    if (
        typeof title !== "string" ||
        title.trim().length < 2 ||
        title.trim().length > 150
    ) {
        return AppError("Lesson title must be between 2 and 150 characters", 400);
    }

    return null;
}

function validate_description(description) {
    if (
        typeof description !== "string" ||
        description.trim().length > 2000
    ) {
        return AppError("Lesson description must not exceed 2000 characters", 400);
    }

    return null;
}

function validate_order(order) {
    if (!Number.isSafeInteger(order) || order < 1) {
        return AppError("Lesson order must be a positive integer", 400);
    }

    return null;
}

function validate_video_value(value, field_name, max_length) {
    if (
        typeof value !== "string" ||
        value.trim().length < 1 ||
        value.trim().length > max_length
    ) {
        return AppError(`${field_name} must be between 1 and ${max_length} characters`, 400);
    }

    return null;
}

const validate_course_id_param = (req, res, next) => {
    const error = validate_id(req.params.course_id, "course ID");

    if (error) {
        return next(error);
    }

    return next();
};

const validate_lesson_id_param = (req, res, next) => {
    const error = validate_id(req.params.id, "lesson ID");

    if (error) {
        return next(error);
    }

    return next();
};

const validate_create_lesson = (req, res, next) => {
    const body_error = validate_body(req, [
        "course_id",
        "title",
        "description",
        "order",
        "video_provider",
        "video_asset_id"
    ]);

    if (body_error) {
        return next(body_error);
    }

    const course_id_error = validate_id(req.body.course_id, "course ID");

    if (course_id_error) {
        return next(course_id_error);
    }

    const title_error = validate_title(req.body.title);

    if (title_error) {
        return next(title_error);
    }

    const order_error = validate_order(req.body.order);

    if (order_error) {
        return next(order_error);
    }

    const provider_error = validate_video_value(
        req.body.video_provider,
        "Video provider",
        50
    );

    if (provider_error) {
        return next(provider_error);
    }

    const asset_error = validate_video_value(
        req.body.video_asset_id,
        "Video asset ID",
        250
    );

    if (asset_error) {
        return next(asset_error);
    }

    if (req.body.description !== undefined) {
        const description_error = validate_description(req.body.description);

        if (description_error) {
            return next(description_error);
        }

        req.body.description = req.body.description.trim();
    }

    req.body.course_id = req.body.course_id.toString();
    req.body.title = req.body.title.trim();
    req.body.video_provider = req.body.video_provider.trim();
    req.body.video_asset_id = req.body.video_asset_id.trim();

    return next();
};

const validate_update_lesson = (req, res, next) => {
    const body_error = validate_body(req, ["title", "description"]);

    if (body_error) {
        return next(body_error);
    }

    if (Object.keys(req.body).length === 0) {
        return next(AppError("At least one lesson field must be provided", 400));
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

    return next();
};

const validate_update_lesson_order = (req, res, next) => {
    const body_error = validate_body(req, ["order"]);

    if (body_error) {
        return next(body_error);
    }

    const order_error = validate_order(req.body.order);

    if (order_error) {
        return next(order_error);
    }

    return next();
};

const validate_empty_body = (req, res, next) => {
    if (req.body === undefined) {
        return next();
    }

    if (
        !req.body ||
        typeof req.body !== "object" ||
        Array.isArray(req.body) ||
        Object.keys(req.body).length > 0
    ) {
        return next(AppError("Request body must be empty", 400));
    }

    return next();
};

module.exports = {
    validate_course_id_param,
    validate_lesson_id_param,
    validate_create_lesson,
    validate_update_lesson,
    validate_update_lesson_order,
    validate_empty_body
};

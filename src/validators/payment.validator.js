
const AppError = require("../utils/AppError");

function is_valid_object_id(value) {
    return typeof value === "string" && /^[a-fA-F0-9]{24}$/.test(value);
}

const validate_create_payment = (req, res, next) => {
    if (!req.body || typeof req.body !== "object" || Array.isArray(req.body)) {
        return next(AppError("Request body must be a JSON object", 400));
    }

    const allowed_fields = ["course_id"];

    const has_unallowed_fields = Object.keys(req.body).some(
        (field_name) => !allowed_fields.includes(field_name)
    );

    if (has_unallowed_fields) {
        return next(AppError("Request contains unsupported fields", 400));
    }

    if (!is_valid_object_id(req.body.course_id)) {
        return next(AppError("Invalid course ID", 400));
    }

    return next();
};

const validate_payment_id_param = (req, res, next) => {
    if (!is_valid_object_id(req.params.id)) {
        return next(AppError("Invalid payment ID", 400));
    }

    return next();
};

const validate_get_my_payments = (req, res, next) => {
    const page = req.query.page === undefined ? 1 : Number(req.query.page);
    const limit = req.query.limit === undefined ? 10 : Number(req.query.limit);

    if (!Number.isSafeInteger(page) || page < 1) {
        return next(AppError("Page must be a positive integer", 400));
    }

    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 50) {
        return next(AppError("Limit must be between 1 and 50", 400));
    }

    req.pagination = { page, limit };

    return next();
};

const validate_kashier_webhook = (req, res, next) => {
    if (!req.body || typeof req.body !== "object" || Array.isArray(req.body)) {
        return next(AppError("Invalid webhook payload", 400));
    }

    const data = req.body.data;

    if (
        typeof req.body.event !== "string" ||
        req.body.event.length === 0 ||
        req.body.event.length > 40 ||
        !data ||
        typeof data !== "object" ||
        Array.isArray(data) ||
        !Array.isArray(data.signatureKeys) ||
        data.signatureKeys.length === 0 ||
        data.signatureKeys.length > 50 ||
        !data.signatureKeys.every(
            (key) => typeof key === "string" && key.length > 0 && key.length <= 60
        )
    ) {
        return next(AppError("Invalid webhook payload", 400));
    }

    return next();
};

const validate_resolve_review = (req, res, next) => {
    const body = req.body === undefined ? {} : req.body;

    if (!body || typeof body !== "object" || Array.isArray(body)) {
        return next(AppError("Request body must be a JSON object", 400));
    }

    if (Object.keys(body).some((field_name) => field_name !== "note")) {
        return next(AppError("Request contains unsupported fields", 400));
    }

    if (body.note !== undefined) {
        if (typeof body.note !== "string" || body.note.trim().length > 250) {
            return next(AppError("Note must be text of at most 250 characters", 400));
        }

        req.body = { note: body.note.trim() };
    } else {
        req.body = {};
    }

    return next();
};

module.exports = {
    validate_resolve_review,
    validate_create_payment,
    validate_payment_id_param,
    validate_get_my_payments,
    validate_kashier_webhook
};

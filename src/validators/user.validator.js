
const AppError = require("../utils/AppError");

function is_valid_email(email) {
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

function has_unallowed_fields(data, allowed_fields) {
    return Object.keys(data).some((field_name) => !allowed_fields.includes(field_name));
}

function validate_user_data(req, next) {
    if (!req.body || typeof req.body !== "object" || Array.isArray(req.body)) {
        return next(AppError("Request body must be a JSON object", 400));
    }

    if (has_unallowed_fields(req.body, ["name", "email", "password"])) {
        return next(AppError("Request contains unsupported fields", 400));
    }

    const user_name = req.body.name;
    const user_email = req.body.email;
    const user_password = req.body.password;

    if (
        typeof user_name !== "string" ||
        user_name.trim().length < 2 ||
        user_name.trim().length > 100
    ) {
        return next(AppError("Name must be between 2 and 100 characters", 400));
    }

    if (typeof user_email !== "string" || !is_valid_email(user_email.trim())) {
        return next(AppError("A valid email is required", 400));
    }

    if (
        typeof user_password !== "string" ||
        user_password.length < 8 ||
        Buffer.byteLength(user_password, "utf8") > 72
    ) {
        return next(AppError("Password must be at least 8 characters and no more than 72 bytes", 400));
    }

    return next();
}

const validate_register_user = (req, res, next) => {
    return validate_user_data(req, next);
};

const validate_login_user = (req, res, next) => {
    if (!req.body || typeof req.body !== "object" || Array.isArray(req.body)) {
        return next(AppError("Request body must be a JSON object", 400));
    }

    if (has_unallowed_fields(req.body, ["email", "password"])) {
        return next(AppError("Request contains unsupported fields", 400));
    }

    const user_email = req.body.email;
    const user_password = req.body.password;

    if (typeof user_email !== "string" || !is_valid_email(user_email.trim())) {
        return next(AppError("A valid email is required", 400));
    }

    if (typeof user_password !== "string" || user_password.length === 0) {
        return next(AppError("Password is required", 400));
    }

    if (Buffer.byteLength(user_password, "utf8") > 72) {
        return next(AppError("Password must not exceed 72 bytes", 400));
    }

    return next();
};

const validate_update_profile = (req, res, next) => {
    if (!req.body || typeof req.body !== "object" || Array.isArray(req.body)) {
        return next(AppError("Request body must be a JSON object", 400));
    }

    if (has_unallowed_fields(req.body, ["name"])) {
        return next(AppError("Only the name field can be updated", 400));
    }

    const user_name = req.body.name;

    if (
        typeof user_name !== "string" ||
        user_name.trim().length < 2 ||
        user_name.trim().length > 100
    ) {
        return next(AppError("Name must be between 2 and 100 characters", 400));
    }

    return next();
};

const validate_get_all_users = (req, res, next) => {
    const allowed_fields = [
        "page",
        "limit",
        "role",
        "account_status",
        "approval_status"
    ];

    if (has_unallowed_fields(req.query, allowed_fields)) {
        return next(AppError("Request contains unsupported query parameters", 400));
    }

    if (
        (req.query.page !== undefined && typeof req.query.page !== "string") ||
        (req.query.limit !== undefined && typeof req.query.limit !== "string")
    ) {
        return next(AppError("Pagination values must be single values", 400));
    }

    const page = req.query.page === undefined ? 1 : Number(req.query.page);
    const limit = req.query.limit === undefined ? 20 : Number(req.query.limit);

    if (!Number.isSafeInteger(page) || page < 1) {
        return next(AppError("Page must be a positive integer", 400));
    }

    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) {
        return next(AppError("Limit must be between 1 and 100", 400));
    }

    if (!Number.isSafeInteger((page - 1) * limit)) {
        return next(AppError("Invalid pagination values", 400));
    }

    const filters = {};

    if (req.query.role !== undefined) {
        if (
            typeof req.query.role !== "string" ||
            !["student", "teacher", "admin"].includes(req.query.role)
        ) {
            return next(AppError("Invalid user role filter", 400));
        }

        filters.role = req.query.role;
    }

    if (req.query.account_status !== undefined) {
        if (
            typeof req.query.account_status !== "string" ||
            !["active", "suspended"].includes(req.query.account_status)
        ) {
            return next(AppError("Invalid account status filter", 400));
        }

        filters.account_status = req.query.account_status;
    }

    if (req.query.approval_status !== undefined) {
        if (
            typeof req.query.approval_status !== "string" ||
            !["not_required", "pending", "approved", "rejected"].includes(req.query.approval_status)
        ) {
            return next(AppError("Invalid approval status filter", 400));
        }

        filters.approval_status = req.query.approval_status;
    }

    req.pagination = {
        page,
        limit,
        filters
    };

    return next();
};

const validate_user_id_param = (req, res, next) => {
    if (
        typeof req.params.id !== "string" ||
        !/^[a-fA-F0-9]{24}$/.test(req.params.id)
    ) {
        return next(AppError("Invalid user ID", 400));
    }

    return next();
};

const validate_reject_teacher = (req, res, next) => {
    if (!req.body || typeof req.body !== "object" || Array.isArray(req.body)) {
        return next(AppError("Request body must be a JSON object", 400));
    }

    if (has_unallowed_fields(req.body, ["rejection_reason"])) {
        return next(AppError("Only rejection_reason is allowed", 400));
    }

    const rejection_reason = req.body.rejection_reason;

    if (
        typeof rejection_reason !== "string" ||
        rejection_reason.trim().length < 1 ||
        rejection_reason.trim().length > 500
    ) {
        return next(AppError("Rejection reason is required and must not exceed 500 characters", 400));
    }

    req.body.rejection_reason = rejection_reason.trim();

    return next();
};

module.exports = {
    validate_register_user,
    validate_login_user,
    validate_update_profile,
    validate_get_all_users,
    validate_user_id_param,
    validate_reject_teacher
};

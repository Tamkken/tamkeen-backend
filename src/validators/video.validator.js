const AppError = require("../utils/AppError");

function validate_object_id(value, field_name) {
    if (typeof value !== "string" || !/^[a-f0-9]{24}$/i.test(value)) {
        return AppError(`Invalid ${field_name}`, 400);
    }
    return null;
}

const validate_create_video_upload = (req, res, next) => {
    if (!req.body || typeof req.body !== "object" || Array.isArray(req.body)) {
        return next(AppError("Request body must be a JSON object", 400));
    }

    const allowed_fields = ["course_id", "title"];
    if (Object.keys(req.body).some((field) => !allowed_fields.includes(field))) {
        return next(AppError("Request contains unsupported fields", 400));
    }

    const course_error = validate_object_id(req.body.course_id, "course ID");
    if (course_error) return next(course_error);

    if (
        typeof req.body.title !== "string" ||
        req.body.title.trim().length < 2 ||
        req.body.title.trim().length > 150
    ) {
        return next(AppError("Video title must be between 2 and 150 characters", 400));
    }

    req.body.course_id = req.body.course_id.trim();
    req.body.title = req.body.title.trim();
    return next();
};

module.exports = { validate_create_video_upload };

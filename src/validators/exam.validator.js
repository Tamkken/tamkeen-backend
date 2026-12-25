const AppError = require("../utils/AppError");

const allowed_exam_fields = [
    "lesson_id",
    "title",
    "description",
    "duration_minutes",
    "questions"
];

const allowed_question_fields = [
    "type",
    "question_text",
    "options",
    "correct_answer",
    "points"
];

function is_valid_object_id(value) {
    return typeof value === "string" && /^[a-fA-F0-9]{24}$/.test(value);
}

function has_unsupported_fields(data, allowed_fields) {
    return Object.keys(data).some(
        (field_name) => !allowed_fields.includes(field_name)
    );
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

function validate_id_param(value, field_name) {
    if (!is_valid_object_id(value)) {
        return AppError(`Invalid ${field_name}`, 400);
    }

    return null;
}

const validate_exam_id_param = (req, res, next) => {
    const error = validate_id_param(req.params.id, "exam ID");

    if (error) {
        return next(error);
    }

    return next();
};

const validate_lesson_id_param = (req, res, next) => {
    const error = validate_id_param(req.params.lesson_id, "lesson ID");

    if (error) {
        return next(error);
    }

    return next();
};

const validate_create_exam = (req, res, next) => {
    if (!req.body || typeof req.body !== "object" || Array.isArray(req.body)) {
        return next(AppError("Request body must be a JSON object", 400));
    }

    if (has_unsupported_fields(req.body, allowed_exam_fields)) {
        return next(AppError("Request contains unsupported fields", 400));
    }

    if (!is_valid_object_id(req.body.lesson_id)) {
        return next(AppError("A valid lesson_id is required", 400));
    }

    if (
        typeof req.body.title !== "string" ||
        req.body.title.trim().length < 2 ||
        req.body.title.trim().length > 150
    ) {
        return next(AppError("Exam title must be between 2 and 150 characters", 400));
    }

    if (req.body.description !== undefined) {
        if (
            typeof req.body.description !== "string" ||
            req.body.description.trim().length > 2000
        ) {
            return next(AppError("Exam description must not exceed 2000 characters", 400));
        }

        req.body.description = req.body.description.trim();
    } else {
        req.body.description = "";
    }

    if (req.body.duration_minutes === undefined) {
        req.body.duration_minutes = 30;
    }

    if (
        !Number.isSafeInteger(req.body.duration_minutes) ||
        req.body.duration_minutes < 1 ||
        req.body.duration_minutes > 180
    ) {
        return next(AppError("Exam duration must be a whole number between 1 and 180 minutes", 400));
    }

    if (
        !Array.isArray(req.body.questions) ||
        req.body.questions.length < 1 ||
        req.body.questions.length > 100
    ) {
        return next(AppError("An exam must contain between 1 and 100 questions", 400));
    }

    for (let question_index = 0; question_index < req.body.questions.length; question_index += 1) {
        const question = req.body.questions[question_index];

        if (!question || typeof question !== "object" || Array.isArray(question)) {
            return next(AppError(`Question ${question_index + 1} must be an object`, 400));
        }

        if (has_unsupported_fields(question, allowed_question_fields)) {
            return next(AppError(`Question ${question_index + 1} contains unsupported fields`, 400));
        }

        if (!["multiple_choice", "true_false"].includes(question.type)) {
            return next(AppError(`Question ${question_index + 1} has an unsupported type`, 400));
        }

        if (
            typeof question.question_text !== "string" ||
            question.question_text.trim().length < 5 ||
            question.question_text.trim().length > 1000
        ) {
            return next(AppError(`Question ${question_index + 1} text must be between 5 and 1000 characters`, 400));
        }

        question.question_text = question.question_text.trim();

        if (question.type === "multiple_choice") {
            if (
                !Array.isArray(question.options) ||
                question.options.length < 2 ||
                question.options.length > 6
            ) {
                return next(AppError(`Question ${question_index + 1} must have between 2 and 6 options`, 400));
            }

            const normalized_options = [];

            for (const option of question.options) {
                if (
                    typeof option !== "string" ||
                    option.trim().length < 1 ||
                    option.trim().length > 300
                ) {
                    return next(AppError(`Each option in question ${question_index + 1} must be between 1 and 300 characters`, 400));
                }

                normalized_options.push(option.trim());
            }

            const unique_options = new Set(
                normalized_options.map((option) => option.toLocaleLowerCase())
            );

            if (unique_options.size !== normalized_options.length) {
                return next(AppError(`Question ${question_index + 1} contains duplicate options`, 400));
            }

            question.options = normalized_options;

            if (
                !Number.isSafeInteger(question.correct_answer) ||
                question.correct_answer < 0 ||
                question.correct_answer >= question.options.length
            ) {
                return next(AppError(`Question ${question_index + 1} must have a valid correct option index`, 400));
            }
        } else {
            if (Object.prototype.hasOwnProperty.call(question, "options")) {
                return next(AppError(`True/false question ${question_index + 1} must not include options`, 400));
            }

            if (typeof question.correct_answer !== "boolean") {
                return next(AppError(`True/false question ${question_index + 1} must have a boolean correct_answer`, 400));
            }
        }

        if (question.points === undefined) {
            question.points = 1;
        }

        if (
            !Number.isSafeInteger(question.points) ||
            question.points < 1 ||
            question.points > 100
        ) {
            return next(AppError(`Question ${question_index + 1} points must be a whole number between 1 and 100`, 400));
        }
    }

    req.body.lesson_id = req.body.lesson_id.toString();
    req.body.title = req.body.title.trim();

    return next();
};

const validate_get_lesson_exams = (req, res, next) => {
    if (has_unsupported_fields(req.query, ["page", "limit"])) {
        return next(AppError("Request contains unsupported query parameters", 400));
    }

    const pagination = validate_pagination(req.query);

    if (pagination instanceof Error) {
        return next(pagination);
    }

    req.pagination = pagination;

    return next();
};

const validate_get_my_exams = validate_get_lesson_exams;

const validate_get_admin_exams = (req, res, next) => {
    const allowed_fields = [
        "page",
        "limit",
        "teacher_id",
        "course_id",
        "lesson_id",
        "is_published"
    ];

    if (has_unsupported_fields(req.query, allowed_fields)) {
        return next(AppError("Request contains unsupported query parameters", 400));
    }

    const pagination = validate_pagination(req.query);

    if (pagination instanceof Error) {
        return next(pagination);
    }

    for (const field_name of ["teacher_id", "course_id", "lesson_id"]) {
        if (
            req.query[field_name] !== undefined &&
            !is_valid_object_id(req.query[field_name])
        ) {
            return next(AppError(`Invalid ${field_name}`, 400));
        }
    }

    let is_published;

    if (req.query.is_published !== undefined) {
        if (req.query.is_published === "true") {
            is_published = true;
        } else if (req.query.is_published === "false") {
            is_published = false;
        } else {
            return next(AppError("is_published must be true or false", 400));
        }
    }

    req.exam_filters = {
        ...pagination,
        teacher_id: req.query.teacher_id,
        course_id: req.query.course_id,
        lesson_id: req.query.lesson_id,
        is_published
    };

    return next();
};

const validate_attempt_exam_id_param = (req, res, next) => {
    const error = validate_id_param(req.params.exam_id, "exam ID");

    if (error) {
        return next(error);
    }

    return next();
};

const validate_attempt_id_param = (req, res, next) => {
    const error = validate_id_param(req.params.attempt_id, "attempt ID");

    if (error) {
        return next(error);
    }

    return next();
};

const validate_submit_exam = (req, res, next) => {
    if (!req.body || typeof req.body !== "object" || Array.isArray(req.body)) {
        return next(AppError("Request body must be a JSON object", 400));
    }

    if (has_unsupported_fields(req.body, ["answers"])) {
        return next(AppError("Request contains unsupported fields", 400));
    }

    if (!Array.isArray(req.body.answers) || req.body.answers.length > 100) {
        return next(AppError("Answers must be an array containing no more than 100 items", 400));
    }

    const seen_question_ids = new Set();

    for (let index = 0; index < req.body.answers.length; index += 1) {
        const submitted = req.body.answers[index];

        if (!submitted || typeof submitted !== "object" || Array.isArray(submitted)) {
            return next(AppError(`Answer ${index + 1} must be an object`, 400));
        }

        if (has_unsupported_fields(submitted, ["question_id", "answer"])) {
            return next(AppError(`Answer ${index + 1} contains unsupported fields`, 400));
        }

        if (!is_valid_object_id(submitted.question_id)) {
            return next(AppError(`Answer ${index + 1} has an invalid question_id`, 400));
        }

        if (seen_question_ids.has(submitted.question_id)) {
            return next(AppError(`Question ${index + 1} was answered more than once`, 400));
        }

        seen_question_ids.add(submitted.question_id);

        if (typeof submitted.answer !== "boolean" && !Number.isSafeInteger(submitted.answer)) {
            return next(AppError(`Answer ${index + 1} must be a boolean or integer`, 400));
        }
    }

    return next();
};

module.exports = {
    validate_create_exam,
    validate_exam_id_param,
    validate_lesson_id_param,
    validate_get_lesson_exams,
    validate_get_my_exams,
    validate_get_admin_exams,
    validate_attempt_exam_id_param,
    validate_attempt_id_param,
    validate_submit_exam
};

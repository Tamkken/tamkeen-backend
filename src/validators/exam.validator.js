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

        if (![
            "multiple_choice",
            "true_false"
        ].includes(question.type)) {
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

    req.body.title = req.body.title.trim();

    return next();
};

module.exports = {
    validate_create_exam
};

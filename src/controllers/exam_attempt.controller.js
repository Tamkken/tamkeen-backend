const {
    get_active_exam_attempt_service,
    start_exam_service,
    submit_exam_service,
    get_exam_attempt_review_service
} = require("../services/exam_attempt.service");

const get_active_exam_attempt = async (req, res, next) => {
    try {
        const attempt = await get_active_exam_attempt_service(
            req.params.exam_id,
            req.user._id
        );

        return res.status(200).json({
            success: true,
            message: attempt
                ? "Active exam attempt retrieved successfully"
                : "No active exam attempt",
            data: attempt
        });
    } catch (error) {
        return next(error);
    }
};

const start_exam = async (req, res, next) => {
    try {
        const attempt = await start_exam_service(
            req.params.exam_id,
            req.user._id
        );

        return res.status(201).json({
            success: true,
            message: "Exam attempt started successfully",
            data: attempt
        });
    } catch (error) {
        return next(error);
    }
};

const submit_exam = async (req, res, next) => {
    try {
        const result = await submit_exam_service(
            req.params.attempt_id,
            req.user._id,
            req.body.answers
        );

        return res.status(200).json({
            success: true,
            message: "Exam submitted successfully",
            data: result
        });
    } catch (error) {
        return next(error);
    }
};

const get_exam_attempt_review = async (req, res, next) => {
    try {
        const review = await get_exam_attempt_review_service(
            req.params.exam_id,
            req.user._id
        );

        return res.status(200).json({
            success: true,
            message: "Exam review retrieved successfully",
            data: review
        });
    } catch (error) {
        return next(error);
    }
};

module.exports = {
    get_active_exam_attempt,
    start_exam,
    submit_exam,
    get_exam_attempt_review
};

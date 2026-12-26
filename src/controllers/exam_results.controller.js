const {
    get_exam_results_service,
    get_student_attempt_service
} = require("../services/exam_results.service");

const get_exam_results = async (req, res, next) => {
    try {
        const data = await get_exam_results_service(
            req.params.exam_id,
            req.user._id,
            req.pagination
        );

        return res.status(200).json({
            success: true,
            message: "Exam results retrieved successfully",
            data
        });
    } catch (error) {
        return next(error);
    }
};

const get_student_attempt = async (req, res, next) => {
    try {
        const data = await get_student_attempt_service(
            req.params.attempt_id,
            req.user._id
        );

        return res.status(200).json({
            success: true,
            message: "Student attempt retrieved successfully",
            data
        });
    } catch (error) {
        return next(error);
    }
};

module.exports = { get_exam_results, get_student_attempt };

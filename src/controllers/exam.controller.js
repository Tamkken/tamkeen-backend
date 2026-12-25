const {
    create_exam_service,
    get_exam_service,
    get_lesson_exams_service,
    get_my_exams_service,
    get_admin_exams_service
} = require("../services/exam.service");

const create_exam = async (req, res, next) => {
    try {
        const exam_data = {
            lesson_id: req.body.lesson_id,
            title: req.body.title,
            description: req.body.description,
            duration_minutes: req.body.duration_minutes,
            questions: req.body.questions
        };

        const new_exam = await create_exam_service(
            req.user._id,
            exam_data
        );

        return res.status(201).json({
            success: true,
            message: "Exam created successfully",
            data: new_exam
        });
    } catch (error) {
        return next(error);
    }
};

const get_exam = async (req, res, next) => {
    try {
        const exam = await get_exam_service(
            req.params.id,
            req.user
        );

        return res.status(200).json({
            success: true,
            message: "Exam retrieved successfully",
            data: exam
        });
    } catch (error) {
        return next(error);
    }
};

const get_lesson_exams = async (req, res, next) => {
    try {
        const result = await get_lesson_exams_service(
            req.params.lesson_id,
            req.user,
            req.pagination.page,
            req.pagination.limit
        );

        return res.status(200).json({
            success: true,
            message: "Lesson exams retrieved successfully",
            data: result
        });
    } catch (error) {
        return next(error);
    }
};

const get_my_exams = async (req, res, next) => {
    try {
        const result = await get_my_exams_service(
            req.user._id,
            req.pagination.page,
            req.pagination.limit
        );

        return res.status(200).json({
            success: true,
            message: "Your exams retrieved successfully",
            data: result
        });
    } catch (error) {
        return next(error);
    }
};

const get_all_exams_admin = async (req, res, next) => {
    try {
        const result = await get_admin_exams_service(req.exam_filters);

        return res.status(200).json({
            success: true,
            message: "Exams retrieved successfully",
            data: result
        });
    } catch (error) {
        return next(error);
    }
};

module.exports = {
    create_exam,
    get_exam,
    get_lesson_exams,
    get_my_exams,
    get_all_exams_admin
};

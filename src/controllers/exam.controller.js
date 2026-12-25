const {
    create_exam_service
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

module.exports = {
    create_exam
};

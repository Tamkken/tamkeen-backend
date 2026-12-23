
const {
    create_lesson_service,
    get_my_course_lessons_service,
    get_my_lesson_service,
    update_lesson_service,
    update_lesson_order_service,
    archive_lesson_service,
    restore_lesson_service,
    get_course_lessons_service,
    get_lesson_playback_service
} = require("../services/lesson.service");

const create_lesson = async (req, res, next) => {
    try {
        const lesson_data = {
            course_id: req.body.course_id,
            title: req.body.title,
            description: req.body.description ?? "",
            order: req.body.order,
            video_provider: req.body.video_provider,
            video_asset_id: req.body.video_asset_id
        };

        const new_lesson = await create_lesson_service(
            req.user._id,
            lesson_data
        );

        return res.status(201).json({
            success: true,
            message: "Lesson created successfully",
            data: new_lesson
        });
    } catch (error) {
        return next(error);
    }
};

const get_my_course_lessons = async (req, res, next) => {
    try {
        const lessons = await get_my_course_lessons_service(
            req.user._id,
            req.params.course_id
        );

        return res.status(200).json({
            success: true,
            message: "Course lessons retrieved successfully",
            data: lessons
        });
    } catch (error) {
        return next(error);
    }
};

const get_my_lesson = async (req, res, next) => {
    try {
        const lesson = await get_my_lesson_service(
            req.user._id,
            req.params.id
        );

        return res.status(200).json({
            success: true,
            message: "Lesson retrieved successfully",
            data: lesson
        });
    } catch (error) {
        return next(error);
    }
};

const update_lesson = async (req, res, next) => {
    try {
        const lesson_data = {};

        if (req.body.title !== undefined) {
            lesson_data.title = req.body.title;
        }

        if (req.body.description !== undefined) {
            lesson_data.description = req.body.description;
        }

        const updated_lesson = await update_lesson_service(
            req.user._id,
            req.params.id,
            lesson_data
        );

        return res.status(200).json({
            success: true,
            message: "Lesson updated successfully",
            data: updated_lesson
        });
    } catch (error) {
        return next(error);
    }
};

const update_lesson_order = async (req, res, next) => {
    try {
        const updated_lesson = await update_lesson_order_service(
            req.user._id,
            req.params.id,
            req.body.order
        );

        return res.status(200).json({
            success: true,
            message: "Lesson order updated successfully",
            data: updated_lesson
        });
    } catch (error) {
        return next(error);
    }
};

const archive_lesson = async (req, res, next) => {
    try {
        const updated_lesson = await archive_lesson_service(
            req.user._id,
            req.params.id
        );

        return res.status(200).json({
            success: true,
            message: "Lesson archived successfully",
            data: updated_lesson
        });
    } catch (error) {
        return next(error);
    }
};

const restore_lesson = async (req, res, next) => {
    try {
        const updated_lesson = await restore_lesson_service(
            req.user._id,
            req.params.id
        );

        return res.status(200).json({
            success: true,
            message: "Lesson restored successfully",
            data: updated_lesson
        });
    } catch (error) {
        return next(error);
    }
};

const get_course_lessons = async (req, res, next) => {
    try {
        const lessons = await get_course_lessons_service(
            req.params.course_id,
            req.user || null
        );

        return res.status(200).json({
            success: true,
            message: "Course lessons retrieved successfully",
            data: lessons
        });
    } catch (error) {
        return next(error);
    }
};

const get_lesson_playback = async (req, res, next) => {
    try {
        const playback_data = await get_lesson_playback_service(
            req.params.id,
            req.user || null
        );

        return res.status(200).json({
            success: true,
            message: "Lesson playback data retrieved successfully",
            data: playback_data
        });
    } catch (error) {
        return next(error);
    }
};

module.exports = {
    create_lesson,
    get_my_course_lessons,
    get_my_lesson,
    update_lesson,
    update_lesson_order,
    archive_lesson,
    restore_lesson,
    get_course_lessons,
    get_lesson_playback
};

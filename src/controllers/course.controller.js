
const {
    create_course_service,
    get_my_courses_service,
    get_my_course_service,
    get_teachers_by_class_subject_service,
    get_public_courses_service,
    get_public_course_service,
    get_admin_courses_service,
    get_admin_course_service,
    update_course_service,
    deactivate_course_service,
    activate_course_service
} = require("../services/course.service");

const create_course = async (req, res, next) => {
    try {
        const course_data = {
            // Never accept teacher_id from req.body.
            teacher_id: req.user._id,
            class_id: req.body.class_id,
            subject_id: req.body.subject_id,
            title: req.body.title,
            description: req.body.description,
            term: req.body.term ?? null,
            academic_year: req.body.academic_year ?? null,
            price: req.body.price,
            access_duration_days: req.body.access_duration_days ?? null
        };

        const new_course = await create_course_service(course_data);

        return res.status(201).json({
            success: true,
            message: "Course created successfully",
            data: new_course
        });
    } catch (error) {
        return next(error);
    }
};

const get_my_courses = async (req, res, next) => {
    try {
        const result = await get_my_courses_service(
            req.user._id,
            req.pagination.page,
            req.pagination.limit
        );

        return res.status(200).json({
            success: true,
            message: "Your courses retrieved successfully",
            data: result
        });
    } catch (error) {
        return next(error);
    }
};

const get_my_course = async (req, res, next) => {
    try {
        const course = await get_my_course_service(
            req.params.id,
            req.user
        );

        return res.status(200).json({
            success: true,
            message: "Course retrieved successfully",
            data: course
        });
    } catch (error) {
        return next(error);
    }
};

const get_all_courses = async (req, res, next) => {
    try {
        const result = await get_public_courses_service(
            req.course_filters
        );

        return res.status(200).json({
            success: true,
            message: "Courses retrieved successfully",
            data: result
        });
    } catch (error) {
        return next(error);
    }
};

const get_teachers_by_class_subject = async (req, res, next) => {
    try {
        const teachers = await get_teachers_by_class_subject_service(
            req.course_filters.class_id,
            req.course_filters.subject_id
        );

        return res.status(200).json({
            success: true,
            message: "Teachers retrieved successfully",
            data: teachers
        });
    } catch (error) {
        return next(error);
    }
};

const get_course = async (req, res, next) => {
    try {
        const course = await get_public_course_service(
            req.params.id
        );

        return res.status(200).json({
            success: true,
            message: "Course retrieved successfully",
            data: course
        });
    } catch (error) {
        return next(error);
    }
};

const get_all_courses_admin = async (req, res, next) => {
    try {
        const result = await get_admin_courses_service(
            req.course_filters
        );

        return res.status(200).json({
            success: true,
            message: "Courses retrieved successfully",
            data: result
        });
    } catch (error) {
        return next(error);
    }
};

const get_course_admin = async (req, res, next) => {
    try {
        const course = await get_admin_course_service(
            req.params.id
        );

        return res.status(200).json({
            success: true,
            message: "Course retrieved successfully",
            data: course
        });
    } catch (error) {
        return next(error);
    }
};

const update_course = async (req, res, next) => {
    try {
        const allowed_fields = [
            "title",
            "description",
            "class_id",
            "subject_id",
            "term",
            "academic_year",
            "price",
            "access_duration_days"
        ];

        const course_data = {};

        // Only copy explicitly allowed fields.
        for (const field of allowed_fields) {
            if (req.body[field] !== undefined) {
                course_data[field] = req.body[field];
            }
        }

        const updated_course = await update_course_service(
            req.params.id,
            course_data,
            req.user
        );

        return res.status(200).json({
            success: true,
            message: "Course updated successfully",
            data: updated_course
        });
    } catch (error) {
        return next(error);
    }
};

const deactivate_course = async (req, res, next) => {
    try {
        const updated_course = await deactivate_course_service(
            req.params.id
        );

        return res.status(200).json({
            success: true,
            message: "Course deactivated successfully",
            data: updated_course
        });
    } catch (error) {
        return next(error);
    }
};

const activate_course = async (req, res, next) => {
    try {
        const updated_course = await activate_course_service(
            req.params.id
        );

        return res.status(200).json({
            success: true,
            message: "Course activated successfully",
            data: updated_course
        });
    } catch (error) {
        return next(error);
    }
};

module.exports = {
    create_course,
    get_my_courses,
    get_my_course,
    get_teachers_by_class_subject,
    get_all_courses,
    get_course,
    get_all_courses_admin,
    get_course_admin,
    update_course,
    deactivate_course,
    activate_course
};

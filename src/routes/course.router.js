
const express = require("express");

const {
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
} = require("../controllers/course.controller");

const {
    validate_course_id_param,
    validate_create_course,
    validate_update_course,
    validate_get_courses,
    validate_get_teachers_by_class_subject,
    validate_get_admin_courses,
    validate_my_courses_pagination
} = require("../validators/course.validator");

const {
    protect,
    authorize_roles,
    require_approved_teacher
} = require("../middleware/auth.middleware");

const router = express.Router();

// ========================================
// Public Routes
// ========================================

// Get public courses.
router.get(
    "/get_all_courses",
    validate_get_courses,
    get_all_courses
);

// Get teachers available for a specific class and subject.
router.get(
    "/get_teachers_by_class_subject",
    validate_get_teachers_by_class_subject,
    get_teachers_by_class_subject
);

// Get one publicly available course.
router.get(
    "/get_course/:id",
    validate_course_id_param,
    get_course
);

// ========================================
// Approved Teacher Routes
// ========================================

// Create a course.
router.post(
    "/create_course",
    protect,
    require_approved_teacher,
    validate_create_course,
    create_course
);

// Get the authenticated teacher's courses.
router.get(
    "/get_my_courses",
    protect,
    require_approved_teacher,
    validate_my_courses_pagination,
    get_my_courses
);

// Get one course owned by the authenticated teacher.
router.get(
    "/get_my_course/:id",
    protect,
    require_approved_teacher,
    validate_course_id_param,
    get_my_course
);

// ========================================
// Teacher / Admin Routes
// ========================================

// A teacher can update their own course.
// An admin can update any course.
// Ownership and teacher approval are checked in the service.
router.patch(
    "/update_course/:id",
    protect,
    authorize_roles("teacher", "admin"),
    validate_course_id_param,
    validate_update_course,
    update_course
);

// ========================================
// Admin Routes
// ========================================

// Get all courses with admin filters.
router.get(
    "/admin/get_all_courses",
    protect,
    authorize_roles("admin"),
    validate_get_admin_courses,
    get_all_courses_admin
);

// Get one course, including inactive courses.
router.get(
    "/admin/get_course/:id",
    protect,
    authorize_roles("admin"),
    validate_course_id_param,
    get_course_admin
);

// Deactivate a course.
router.patch(
    "/admin/deactivate_course/:id",
    protect,
    authorize_roles("admin"),
    validate_course_id_param,
    deactivate_course
);

// Activate a course.
router.patch(
    "/admin/activate_course/:id",
    protect,
    authorize_roles("admin"),
    validate_course_id_param,
    activate_course
);

module.exports = router;

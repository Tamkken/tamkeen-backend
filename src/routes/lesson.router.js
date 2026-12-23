
const express = require("express");

const {
    create_lesson,
    get_my_course_lessons,
    get_my_lesson,
    update_lesson,
    update_lesson_order,
    archive_lesson,
    restore_lesson,
    get_course_lessons,
    get_lesson_playback
} = require("../controllers/lesson.controller");

const {
    validate_course_id_param,
    validate_lesson_id_param,
    validate_create_lesson,
    validate_update_lesson,
    validate_update_lesson_order,
    validate_empty_body
} = require("../validators/lesson.validator");

const {
    protect,
    authorize_roles,
    require_approved_teacher
} = require("../middleware/auth.middleware");

const { optional_protect } = require("../middleware/optional_auth.middleware");

const router = express.Router();

// Public course lessons. Authentication is optional.
router.get(
    "/get_course_lessons/:course_id",
    optional_protect,
    validate_course_id_param,
    get_course_lessons
);

// Public free preview / authorized lesson playback.
router.get(
    "/get_lesson_playback/:id",
    optional_protect,
    validate_lesson_id_param,
    get_lesson_playback
);

// Teacher routes.
router.post(
    "/create_lesson",
    protect,
    authorize_roles("teacher"),
    require_approved_teacher,
    validate_create_lesson,
    create_lesson
);

router.get(
    "/get_my_course_lessons/:course_id",
    protect,
    authorize_roles("teacher"),
    require_approved_teacher,
    validate_course_id_param,
    get_my_course_lessons
);

router.get(
    "/get_my_lesson/:id",
    protect,
    authorize_roles("teacher"),
    require_approved_teacher,
    validate_lesson_id_param,
    get_my_lesson
);

router.patch(
    "/update_lesson/:id",
    protect,
    authorize_roles("teacher"),
    require_approved_teacher,
    validate_lesson_id_param,
    validate_update_lesson,
    update_lesson
);

router.patch(
    "/update_lesson_order/:id",
    protect,
    authorize_roles("teacher"),
    require_approved_teacher,
    validate_lesson_id_param,
    validate_update_lesson_order,
    update_lesson_order
);

router.patch(
    "/archive_lesson/:id",
    protect,
    authorize_roles("teacher"),
    require_approved_teacher,
    validate_lesson_id_param,
    validate_empty_body,
    archive_lesson
);

router.patch(
    "/restore_lesson/:id",
    protect,
    authorize_roles("teacher"),
    require_approved_teacher,
    validate_lesson_id_param,
    validate_empty_body,
    restore_lesson
);

module.exports = router;

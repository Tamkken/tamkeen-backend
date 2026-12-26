const express = require("express");

const {
    create_exam,
    get_exam,
    get_lesson_exams,
    get_my_exams,
    get_all_exams_admin
} = require("../controllers/exam.controller");

const {
    validate_create_exam,
    validate_exam_id_param,
    validate_lesson_id_param,
    validate_get_lesson_exams,
    validate_get_my_exams,
    validate_get_admin_exams
} = require("../validators/exam.validator");

const {
    protect,
    authorize_roles,
    require_approved_teacher
} = require("../middleware/auth.middleware");
const { no_store } = require("../middleware/security.middleware");
const {
    get_active_exam_attempt,
    start_exam,
    submit_exam,
    get_exam_attempt_review
} = require("../controllers/exam_attempt.controller");
const {
    validate_attempt_exam_id_param,
    validate_attempt_id_param,
    validate_submit_exam
} = require("../validators/exam.validator");

const {
    get_exam_results,
    get_student_attempt
} = require("../controllers/exam_results.controller");

const router = express.Router();

// A student only receives published exam questions after an active course subscription.
// Teachers can read their own course exams, and admins can read any exam.
router.get(
    "/get_exam/:id",
    protect,
    authorize_roles("student", "teacher", "admin"),
    no_store,
    validate_exam_id_param,
    get_exam
);

// List exams attached to one lesson. The service applies role-specific access.
router.get(
    "/get_lesson_exams/:lesson_id",
    protect,
    authorize_roles("student", "teacher", "admin"),
    no_store,
    validate_lesson_id_param,
    validate_get_lesson_exams,
    get_lesson_exams
);

// Teacher's own exams, including the answer keys for management and review.
router.get(
    "/get_my_exams",
    protect,
    authorize_roles("teacher"),
    require_approved_teacher,
    no_store,
    validate_get_my_exams,
    get_my_exams
);

// Admin exam management: all exams, including unpublished exams.
router.get(
    "/admin/get_all_exams",
    protect,
    authorize_roles("admin"),
    no_store,
    validate_get_admin_exams,
    get_all_exams_admin
);

router.post(
    "/create_exam",
    protect,
    authorize_roles("teacher"),
    require_approved_teacher,
    validate_create_exam,
    create_exam
);

// Student exam attempts. Access and active subscription are rechecked in the service.
router.get(
    "/get_active_attempt/:exam_id",
    protect,
    authorize_roles("student"),
    no_store,
    validate_attempt_exam_id_param,
    get_active_exam_attempt
);

router.post(
    "/start_exam/:exam_id",
    protect,
    authorize_roles("student"),
    no_store,
    validate_attempt_exam_id_param,
    start_exam
);

router.post(
    "/submit_exam/:attempt_id",
    protect,
    authorize_roles("student"),
    no_store,
    validate_attempt_id_param,
    validate_submit_exam,
    submit_exam
);

// Available only after the attempt is submitted or expired.
router.get(
    "/get_attempt_review/:exam_id",
    protect,
    authorize_roles("student"),
    no_store,
    validate_attempt_exam_id_param,
    get_exam_attempt_review
);

// Teacher: students' grades for one of their own exams.
router.get(
    "/get_exam_results/:exam_id",
    protect,
    authorize_roles("teacher"),
    require_approved_teacher,
    no_store,
    validate_attempt_exam_id_param,
    validate_get_lesson_exams,
    get_exam_results
);

// Teacher: one student's finished attempt with their answers.
router.get(
    "/get_student_attempt/:attempt_id",
    protect,
    authorize_roles("teacher"),
    require_approved_teacher,
    no_store,
    validate_attempt_id_param,
    get_student_attempt
);

module.exports = router;

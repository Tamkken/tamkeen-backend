const express = require("express");

const {
    create_exam
} = require("../controllers/exam.controller");

const {
    validate_create_exam
} = require("../validators/exam.validator");

const {
    protect,
    authorize_roles,
    require_approved_teacher
} = require("../middleware/auth.middleware");

const router = express.Router();

router.post(
    "/create_exam",
    protect,
    authorize_roles("teacher"),
    require_approved_teacher,
    validate_create_exam,
    create_exam
);

module.exports = router;

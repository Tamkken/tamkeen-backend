const express = require("express");
const { rateLimit } = require("express-rate-limit");

const { create_video_upload } = require("../controllers/video.controller");
const { validate_create_video_upload } = require("../validators/video.validator");
const {
    protect,
    authorize_roles,
    require_approved_teacher
} = require("../middleware/auth.middleware");

const router = express.Router();

const create_upload_limiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 10,
    keyGenerator: (req) => String(req.user._id),
    standardHeaders: "draft-8",
    legacyHeaders: false,
    message: {
        success: false,
        message: "Too many video upload sessions. Please try again later."
    }
});

router.post(
    "/create_upload",
    protect,
    authorize_roles("teacher"),
    require_approved_teacher,
    create_upload_limiter,
    validate_create_video_upload,
    create_video_upload
);

module.exports = router;

const express = require("express");

const {
    get_all_classes,
    get_all_classes_admin,
    get_class,
    create_class,
    update_class,
    deactivate_class,
    activate_class,
    add_subject,
    update_subject,
    deactivate_subject,
    activate_subject
} = require("../controllers/class.controller");

const {
    validate_class_id_param,
    validate_class_and_subject_ids,
    validate_create_class,
    validate_update_class,
    validate_add_subject,
    validate_update_subject,
    validate_get_all_classes,
    validate_get_all_classes_admin
} = require("../validators/class.validator");

const {
    protect,
    authorize_roles
} = require("../middleware/auth.middleware");

const router = express.Router();

// Public catalog endpoints return active classes and active subjects only.
router.get(
    "/get_all_classes",
    validate_get_all_classes,
    get_all_classes
);

router.get(
    "/get_class/:id",
    validate_class_id_param,
    get_class
);

// Admin endpoints can view active and inactive catalog data.
router.get(
    "/admin/get_all_classes",
    protect,
    authorize_roles("admin"),
    validate_get_all_classes_admin,
    get_all_classes_admin
);

router.post(
    "/create_class",
    protect,
    authorize_roles("admin"),
    validate_create_class,
    create_class
);

router.patch(
    "/update_class/:id",
    protect,
    authorize_roles("admin"),
    validate_class_id_param,
    validate_update_class,
    update_class
);

router.patch(
    "/deactivate_class/:id",
    protect,
    authorize_roles("admin"),
    validate_class_id_param,
    deactivate_class
);

router.patch(
    "/activate_class/:id",
    protect,
    authorize_roles("admin"),
    validate_class_id_param,
    activate_class
);

router.post(
    "/add_subject/:id",
    protect,
    authorize_roles("admin"),
    validate_class_id_param,
    validate_add_subject,
    add_subject
);

router.patch(
    "/update_subject/:id/:subject_id",
    protect,
    authorize_roles("admin"),
    validate_class_and_subject_ids,
    validate_update_subject,
    update_subject
);

router.patch(
    "/deactivate_subject/:id/:subject_id",
    protect,
    authorize_roles("admin"),
    validate_class_and_subject_ids,
    deactivate_subject
);

router.patch(
    "/activate_subject/:id/:subject_id",
    protect,
    authorize_roles("admin"),
    validate_class_and_subject_ids,
    activate_subject
);

module.exports = router;
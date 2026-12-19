const express = require("express");
const {
  register_student,
  register_teacher,
  login_user,
  refresh_user,
  logout_user,
  get_my_profile,
  update_my_profile,
  get_all_users,
  approve_teacher,
  reject_teacher,
  suspend_user,
  activate_user,
} = require("../controllers/user.controller");

const {
  validate_register_user,
  validate_login_user,
  validate_update_profile,
  validate_get_all_users,
  validate_user_id_param,
  validate_reject_teacher,
} = require("../validators/user.validator");

const { protect, authorize_roles } = require("../middleware/auth.middleware");

const {
  login_limiter,
  register_limiter,
  refresh_limiter,
} = require("../middleware/rate_limit.middleware");

const router = express.Router();

router.post(
  "/register_student",
  register_limiter,
  validate_register_user,
  register_student,
);

router.post(
  "/register_teacher",
  register_limiter,
  validate_register_user,
  register_teacher,
);

router.post("/login", login_limiter, validate_login_user, login_user);

router.post("/refresh", refresh_limiter, refresh_user);

router.post("/logout", protect, logout_user);

router.get("/me", protect, get_my_profile);

router.patch("/me", protect, validate_update_profile, update_my_profile);

router.get(
  "/get_all_users",
  protect,
  authorize_roles("admin"),
  validate_get_all_users,
  get_all_users,
);

router.patch(
  "/approve_teacher/:id",
  protect,
  authorize_roles("admin"),
  validate_user_id_param,
  approve_teacher,
);

router.patch(
  "/reject_teacher/:id",
  protect,
  authorize_roles("admin"),
  validate_user_id_param,
  validate_reject_teacher,
  reject_teacher,
);

router.patch(
  "/suspend_user/:id",
  protect,
  authorize_roles("admin"),
  validate_user_id_param,
  suspend_user,
);

router.patch(
  "/activate_user/:id",
  protect,
  authorize_roles("admin"),
  validate_user_id_param,
  activate_user,
);

module.exports = router;

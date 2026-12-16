const {
  register_user_service,
  login_user_service,
  refresh_user_token_service,
  logout_user_service,
  update_user_profile_service,
  get_all_users_service,
  approve_teacher_service,
  reject_teacher_service,
  suspend_user_service,
  activate_user_service,
} = require("../services/user.service");

const {
  auth_cookie_name,
  refresh_cookie_name,
  get_auth_cookie_options,
  get_refresh_cookie_options,
} = require("../utils/auth_cookie");

const access_cookie_max_age = 15 * 60 * 1000;
const refresh_cookie_max_age = 7 * 24 * 60 * 60 * 1000;

function set_auth_cookies(res, auth_data) {
  return res
    .cookie(auth_cookie_name, auth_data.access_token, {
      ...get_auth_cookie_options(),
      maxAge: access_cookie_max_age,
    })
    .cookie(refresh_cookie_name, auth_data.refresh_token, {
      ...get_refresh_cookie_options(),
      maxAge: refresh_cookie_max_age,
    });
}

function clear_auth_cookies(res) {
  return res
    .clearCookie(auth_cookie_name, get_auth_cookie_options())
    .clearCookie(refresh_cookie_name, get_refresh_cookie_options());
}

const register_student = async (req, res, next) => {
  try {
    const user_data = {
      name: req.body.name.trim(),
      email: req.body.email.trim().toLowerCase(),
      password: req.body.password,
    };

    const register_data = await register_user_service(user_data, "student");

    set_auth_cookies(res, register_data);

    return res.status(201).json({
      success: true,
      message: "Student account created successfully",
      data: register_data.user,
    });
  } catch (error) {
    return next(error);
  }
};

const register_teacher = async (req, res, next) => {
  try {
    const user_data = {
      name: req.body.name.trim(),
      email: req.body.email.trim().toLowerCase(),
      password: req.body.password,
    };

    const register_data = await register_user_service(user_data, "teacher");

    set_auth_cookies(res, register_data);

    return res.status(201).json({
      success: true,
      message: "Teacher account created and is waiting for admin approval",
      data: register_data.user,
    });
  } catch (error) {
    return next(error);
  }
};

const login_user = async (req, res, next) => {
  try {
    const user_email = req.body.email.trim().toLowerCase();
    const user_password = req.body.password;

    const login_data = await login_user_service(user_email, user_password);

    set_auth_cookies(res, login_data);

    return res.status(200).json({
      success: true,
      message: "Login successful",
      data: login_data.user,
    });
  } catch (error) {
    return next(error);
  }
};

const refresh_user = async (req, res, next) => {
  try {
    const refresh_token = req.cookies && req.cookies[refresh_cookie_name];

    const refresh_data = await refresh_user_token_service(refresh_token);

    set_auth_cookies(res, refresh_data);

    return res.status(200).json({
      success: true,
      message: "Login tokens refreshed successfully",
      data: refresh_data.user,
    });
  } catch (error) {
    if (error.statusCode === 401 || error.statusCode === 403) {
      clear_auth_cookies(res);
    }

    return next(error);
  }
};

const logout_user = async (req, res, next) => {
  try {
    await logout_user_service(req.user._id);

    clear_auth_cookies(res);

    return res.status(200).json({
      success: true,
      message: "Logout successful. Your login tokens have been revoked",
      data: null,
    });
  } catch (error) {
    return next(error);
  }
};

const get_my_profile = (req, res) => {
  return res.status(200).json({
    success: true,
    message: "User profile retrieved successfully",
    data: req.user,
  });
};

const update_my_profile = async (req, res, next) => {
  try {
    const user_data = {
      name: req.body.name.trim(),
    };

    const updated_user = await update_user_profile_service(
      req.user._id,
      user_data,
    );

    return res.status(200).json({
      success: true,
      message: "User profile updated successfully",
      data: updated_user,
    });
  } catch (error) {
    return next(error);
  }
};

const get_all_users = async (req, res, next) => {
  try {
    const users_data = await get_all_users_service(
      req.pagination.page,
      req.pagination.limit,
      req.pagination.filters,
    );

    return res.status(200).json({
      success: true,
      message: "Users retrieved successfully",
      data: users_data,
    });
  } catch (error) {
    return next(error);
  }
};

const approve_teacher = async (req, res, next) => {
  try {
    const updated_user = await approve_teacher_service(req.params.id);

    return res.status(200).json({
      success: true,
      message: "Teacher approved successfully",
      data: updated_user,
    });
  } catch (error) {
    return next(error);
  }
};

const reject_teacher = async (req, res, next) => {
  try {
    const updated_user = await reject_teacher_service(
      req.params.id,
      req.body.rejection_reason,
    );

    return res.status(200).json({
      success: true,
      message: "Teacher rejected successfully",
      data: updated_user,
    });
  } catch (error) {
    return next(error);
  }
};

const suspend_user = async (req, res, next) => {
  try {
    const updated_user = await suspend_user_service(req.params.id);

    return res.status(200).json({
      success: true,
      message: "User suspended successfully",
      data: updated_user,
    });
  } catch (error) {
    return next(error);
  }
};

const activate_user = async (req, res, next) => {
  try {
    const updated_user = await activate_user_service(req.params.id);

    return res.status(200).json({
      success: true,
      message: "User activated successfully",
      data: updated_user,
    });
  } catch (error) {
    return next(error);
  }
};

module.exports = {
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
};

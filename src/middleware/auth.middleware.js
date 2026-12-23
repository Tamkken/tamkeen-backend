
const mongoose = require("mongoose");
const jwt = require("jsonwebtoken");

const AppError = require("../utils/AppError");
const { auth_cookie_name } = require("../utils/auth_cookie");
const {
    get_user_by_id_service
} = require("../services/user.service");

const protect = async (req, res, next) => {
    try {
        const token = req.cookies && req.cookies[auth_cookie_name];

        if (!token) {
            return next(AppError("Please login to access this resource", 401));
        }

        if (!process.env.JWT_SECRET) {
            throw new Error("JWT_SECRET is not configured");
        }

        let decoded_token;

        try {
            decoded_token = jwt.verify(
                token,
                process.env.JWT_SECRET,
                {
                    algorithms: ["HS256"]
                }
            );
        } catch (error) {
            if (
                error.name === "TokenExpiredError" ||
                error.name === "JsonWebTokenError" ||
                error.name === "NotBeforeError"
            ) {
                return next(AppError("Invalid or expired login session", 401));
            }

            return next(error);
        }

        if (
            !decoded_token ||
            typeof decoded_token.user_id !== "string" ||
            !mongoose.isObjectIdOrHexString(decoded_token.user_id) ||
            !Number.isSafeInteger(decoded_token.token_version) ||
            decoded_token.token_version < 0
        ) {
            return next(AppError("Invalid or expired login session", 401));
        }

        const user = await get_user_by_id_service(
            decoded_token.user_id
        );

        if (process.env.DEBUG_AUTH_LOOKUP === "true") {
            console.log("[AUTH MIDDLEWARE DIAGNOSTICS]", {
                request_path: req.originalUrl,
                received_cookies: Object.keys(req.cookies || {}),
                expected_cookie: auth_cookie_name,
                decoded_user_id: decoded_token.user_id,
                decoded_token_version: decoded_token.token_version,
                database: mongoose.connection.name,
                connection_state: mongoose.connection.readyState,
                user_found: Boolean(user)
            });
        }

        if (!user) {
            return next(AppError("User account was not found", 401));
        }

        if (user.account_status !== "active") {
            return next(AppError("This account is suspended", 403));
        }

        if (decoded_token.token_version !== user.token_version) {
            return next(AppError("Invalid or expired login session", 401));
        }

        req.user = user;

        return next();
    } catch (error) {
        return next(error);
    }
};

const authorize_roles = (...allowed_roles) => {
    return (req, res, next) => {
        if (!req.user) {
            return next(AppError("Please login to access this resource", 401));
        }

        if (!allowed_roles.includes(req.user.role)) {
            return next(AppError("You do not have permission to access this resource", 403));
        }

        return next();
    };
};

const require_approved_teacher = (req, res, next) => {
    if (!req.user || req.user.role !== "teacher") {
        return next(AppError("Teacher account is required", 403));
    }

    if (req.user.approval_status !== "approved") {
        return next(AppError("Your teacher account is waiting for admin approval", 403));
    }

    return next();
};

module.exports = {
    protect,
    authorize_roles,
    require_approved_teacher
};

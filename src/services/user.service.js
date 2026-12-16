const bcrypt = require("bcrypt");
const jwt = require("jsonwebtoken");
const crypto = require("crypto");

const User = require("../models/user");
const AppError = require("../utils/AppError");

const password_salt_rounds = 12;
const access_token_expiry = "15m";
const refresh_token_expiry = 7 * 24 * 60 * 60 * 1000;

function get_jwt_secret() {
    if (!process.env.JWT_SECRET) {
        throw new Error("JWT_SECRET is not configured");
    }

    return process.env.JWT_SECRET;
}

function create_auth_token(user_id, token_version) {
    return jwt.sign(
        {
            user_id: user_id.toString(),
            token_version
        },
        get_jwt_secret(),
        {
            expiresIn: access_token_expiry,
            algorithm: "HS256"
        }
    );
}

function create_refresh_token() {
    return crypto.randomBytes(64).toString("hex");
}

function hash_refresh_token(refresh_token) {
    return crypto
        .createHash("sha256")
        .update(refresh_token)
        .digest("hex");
}

function format_user_data(user) {
    const user_data = user.toObject();

    delete user_data.password_hash;
    delete user_data.token_version;
    delete user_data.refresh_token_hash;
    delete user_data.refresh_token_expires_at;
    delete user_data.__v;

    return user_data;
}

// Each user has one active refresh token.
// A new login replaces the previous refresh token.
async function create_auth_tokens_service(user_id) {
    get_jwt_secret();

    const refresh_token = create_refresh_token();
    const refresh_token_hash = hash_refresh_token(refresh_token);
    const refresh_token_expires_at = new Date(Date.now() + refresh_token_expiry);

    const user = await User.findOneAndUpdate(
        {
            _id: user_id,
            account_status: "active"
        },
        {
            $inc: {
                token_version: 1
            },
            $set: {
                refresh_token_hash,
                refresh_token_expires_at
            }
        },
        {
            returnDocument: "after",
            runValidators: true
        }
    ).select("+token_version");

    if (!user) {
        throw AppError("User not found or account is suspended", 403);
    }

    if (!Number.isSafeInteger(user.token_version) || user.token_version < 0) {
        throw new Error("User token version is invalid");
    }

    const access_token = create_auth_token(user._id, user.token_version);

    return {
        user: format_user_data(user),
        access_token,
        refresh_token
    };
}

async function revoke_user_auth_tokens_service(user_id) {
    const updated_user = await User.findByIdAndUpdate(
        user_id,
        {
            $inc: {
                token_version: 1
            },
            $unset: {
                refresh_token_hash: 1,
                refresh_token_expires_at: 1
            }
        },
        {
            returnDocument: "after",
            runValidators: true
        }
    );

    if (!updated_user) {
        throw AppError("User not found", 404);
    }

    return true;
}

async function register_user_service(user_data, user_role) {
    if (!["student", "teacher"].includes(user_role)) {
        throw AppError("Invalid user role", 400);
    }

    const password_hash = await bcrypt.hash(
        user_data.password,
        password_salt_rounds
    );

    const new_user = new User({
        name: user_data.name,
        email: user_data.email,
        password_hash,
        role: user_role,
        account_status: "active",
        approval_status: user_role === "teacher" ? "pending" : "not_required",
        token_version: 0
    });

    try {
        await new_user.save();
    } catch (error) {
        if (error.code === 11000) {
            throw AppError("Email is already registered", 409);
        }

        throw error;
    }

    try {
        return await create_auth_tokens_service(new_user._id);
    } catch (error) {
        await User.findByIdAndDelete(new_user._id);
        throw error;
    }
}

async function login_user_service(email, password) {
    const user = await User.findOne({
        email
    }).select("account_status +password_hash").lean();

    if (!user) {
        throw AppError("Invalid email or password", 401);
    }

    const password_matches = await bcrypt.compare(
        password,
        user.password_hash
    );

    if (!password_matches) {
        throw AppError("Invalid email or password", 401);
    }

    if (user.account_status !== "active") {
        throw AppError("This account is suspended", 403);
    }

    return await create_auth_tokens_service(user._id);
}

async function refresh_user_token_service(refresh_token) {
    if (
        typeof refresh_token !== "string" ||
        !/^[a-f0-9]{128}$/i.test(refresh_token)
    ) {
        throw AppError("Invalid or expired refresh token", 401);
    }

    get_jwt_secret();

    const current_date = new Date();
    const old_refresh_token_hash = hash_refresh_token(refresh_token);

    // Find the user who owns this valid refresh token.
    const user = await User.findOne({
        refresh_token_hash: old_refresh_token_hash,
        refresh_token_expires_at: {
            $gt: current_date
        }
    }).select("+token_version +refresh_token_hash +refresh_token_expires_at");

    if (!user) {
        throw AppError("Invalid or expired refresh token. Please login again", 401);
    }

    if (user.account_status !== "active") {
        await revoke_user_auth_tokens_service(user._id);
        throw AppError("This account is suspended", 403);
    }

    if (!Number.isSafeInteger(user.token_version) || user.token_version < 0) {
        throw new Error("User token version is invalid");
    }

    const new_refresh_token = create_refresh_token();
    const new_refresh_token_hash = hash_refresh_token(new_refresh_token);
    const new_refresh_token_expires_at = new Date(Date.now() + refresh_token_expiry);

    // Atomic rotation: the old hash can only be replaced once.
    const updated_user = await User.findOneAndUpdate(
        {
            _id: user._id,
            account_status: "active",
            token_version: user.token_version,
            refresh_token_hash: old_refresh_token_hash,
            refresh_token_expires_at: {
                $gt: current_date
            }
        },
        {
            $set: {
                refresh_token_hash: new_refresh_token_hash,
                refresh_token_expires_at: new_refresh_token_expires_at
            }
        },
        {
            returnDocument: "after",
            runValidators: true
        }
    ).select("+token_version");

    if (!updated_user) {
        const latest_user = await User.findById(user._id).select("account_status");

        if (latest_user && latest_user.account_status !== "active") {
            throw AppError("This account is suspended", 403);
        }

        throw AppError("Invalid or expired refresh token. Please login again", 401);
    }

    const access_token = create_auth_token(
        updated_user._id,
        updated_user.token_version
    );

    return {
        user: format_user_data(updated_user),
        access_token,
        refresh_token: new_refresh_token
    };
}

async function logout_user_service(user_id) {
    return await revoke_user_auth_tokens_service(user_id);
}


async function get_user_by_id_service(user_id) {
    const normalized_id = user_id?.toString();

    const user = await User.findById(normalized_id)
        .select("+token_version -password_hash")

    if (process.env.DEBUG_AUTH_LOOKUP === "true") {
        console.log("[AUTH LOOKUP DEBUG]", {
            lookup_id: normalized_id,
            database: User.db.name,
            collection: User.collection.collectionName,
            connection_state: User.db.readyState,
            found: Boolean(user)
        });
    }

    return user;
}


async function update_user_profile_service(user_id, user_data) {
    const updated_user = await User.findByIdAndUpdate(
        user_id,
        {
            name: user_data.name
        },
        {
            returnDocument: "after",
            runValidators: true
        }
    );

    if (!updated_user) {
        throw AppError("User not found", 404);
    }

    return updated_user;
}

// Only teachers with pending approval status can be approved.
async function approve_teacher_service(teacher_id) {
    const updated_user = await User.findOneAndUpdate(
        {
            _id: teacher_id,
            role: "teacher",
            approval_status: "pending"
        },
        {
            $set: {
                approval_status: "approved"
            },
            $unset: {
                rejection_reason: 1
            }
        },
        {
            returnDocument: "after",
            runValidators: true
        }
    );

    if (updated_user) {
        return updated_user;
    }

    const existing_user = await User.findById(teacher_id)
        .select("role approval_status");

    if (!existing_user) {
        throw AppError("User not found", 404);
    }

    if (existing_user.role !== "teacher") {
        throw AppError("This action is only available for teacher accounts", 409);
    }

    throw AppError("Only pending teachers can be approved", 409);
}

// Rejected teacher accounts are kept with their rejection reason.
async function reject_teacher_service(teacher_id, rejection_reason) {
    const updated_user = await User.findOneAndUpdate(
        {
            _id: teacher_id,
            role: "teacher",
            approval_status: "pending"
        },
        {
            $set: {
                approval_status: "rejected",
                rejection_reason
            }
        },
        {
            returnDocument: "after",
            runValidators: true
        }
    );

    if (updated_user) {
        return updated_user;
    }

    const existing_user = await User.findById(teacher_id)
        .select("role approval_status");

    if (!existing_user) {
        throw AppError("User not found", 404);
    }

    if (existing_user.role !== "teacher") {
        throw AppError("This action is only available for teacher accounts", 409);
    }

    throw AppError("Only pending teachers can be rejected", 409);
}

async function update_user_account_status_service(user_id, current_status, new_status) {
    const updated_user = await User.findOneAndUpdate(
        {
            _id: user_id,
            role: { $in: ["student", "teacher"] },
            account_status: current_status
        },
        {
            $set: {
                account_status: new_status
            },
            $inc: {
                token_version: 1
            },
            $unset: {
                refresh_token_hash: 1,
                refresh_token_expires_at: 1
            }
        },
        {
            returnDocument: "after",
            runValidators: true
        }
    );

    if (!updated_user) {
        const existing_user = await User.findById(user_id)
            .select("role account_status");

        if (!existing_user) {
            throw AppError("User not found", 404);
        }

        if (existing_user.role === "admin") {
            throw AppError("Admin accounts cannot be changed through this endpoint", 403);
        }

        throw AppError(
            `Only ${current_status} student or teacher accounts can be changed`,
            409
        );
    }

    return updated_user;
}

async function suspend_user_service(user_id) {
    return await update_user_account_status_service(
        user_id,
        "active",
        "suspended"
    );
}

async function activate_user_service(user_id) {
    return await update_user_account_status_service(
        user_id,
        "suspended",
        "active"
    );
}

async function get_all_users_service(page, limit, filters = {}) {
    const skip = (page - 1) * limit;

    const [users, total_users] = await Promise.all([
        User.find(filters)
            .select("name email role account_status approval_status rejection_reason createdAt updatedAt")
            .sort({ createdAt: -1, _id: -1 })
            .skip(skip)
            .limit(limit)
            .lean(),

        User.countDocuments(filters)
    ]);

    return {
        users,
        pagination: {
            current_page: page,
            limit,
            total_users,
            total_pages: Math.ceil(total_users / limit)
        }
    };
}

module.exports = {
    register_user_service,
    login_user_service,
    refresh_user_token_service,
    logout_user_service,
    get_user_by_id_service,
    revoke_user_auth_tokens_service,
    update_user_profile_service,
    get_all_users_service,
    approve_teacher_service,
    reject_teacher_service,
    suspend_user_service,
    activate_user_service
};

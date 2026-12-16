
require("dotenv").config();

const crypto = require("crypto");
const bcrypt = require("bcrypt");
const mongoose = require("mongoose");

const app = require("../src/app");
const User = require("../src/models/user");

const access_cookie_name = "eduai_token";
const refresh_cookie_name = "eduai_refresh_token";

const cookie_paths = {
    [access_cookie_name]: "/api",
    [refresh_cookie_name]: "/api/users/refresh"
};

const cookie_jar = () => new Map();
const created_user_ids = [];

let server;
let base_url;
let passed = 0;
let failed = 0;

function assert(condition, message) {
    if (!condition) {
        throw new Error(message);
    }
}

function save_response_cookies(response, jar) {
    let headers = [];

    if (typeof response.headers.getSetCookie === "function") {
        headers = response.headers.getSetCookie();
    } else {
        const combined = response.headers.get("set-cookie") || "";

        for (const name of Object.keys(cookie_paths)) {
            const match = combined.match(
                new RegExp(`(?:^|,\\s*)${name}=([^;]*)`)
            );

            if (match) {
                headers.push(`${name}=${match[1]}`);
            }
        }
    }

    for (const header of headers) {
        const match = header.match(
            /^(eduai_token|eduai_refresh_token)=([^;]*)/
        );

        if (!match) {
            continue;
        }

        const name = match[1];
        const value = match[2];

        if (value === "" || /Max-Age=0/i.test(header)) {
            jar.delete(name);
        } else {
            jar.set(name, {
                value,
                path: cookie_paths[name]
            });
        }
    }
}

function make_cookie_header(jar, request_path) {
    const cookies = [];

    for (const [name, data] of jar.entries()) {
        if (request_path.startsWith(data.path)) {
            cookies.push(`${name}=${data.value}`);
        }
    }

    return cookies.join("; ");
}

async function request(method, path, options = {}) {
    const jar = options.jar || cookie_jar();

    const headers = {};
    const cookie = make_cookie_header(jar, path);

    if (cookie) {
        headers.Cookie = cookie;
    }

    const request_options = {
        method,
        headers
    };

    if (options.body !== undefined) {
        headers["Content-Type"] = "application/json";
        request_options.body = JSON.stringify(options.body);
    }

    const response = await fetch(`${base_url}${path}`, request_options);

    save_response_cookies(response, jar);

    const text = await response.text();

    let body = null;

    if (text) {
        try {
            body = JSON.parse(text);
        } catch (error) {
            body = text;
        }
    }

    return {
        status: response.status,
        body,
        jar
    };
}

async function check(name, method, path, expected_status, options = {}) {
    const response = await request(method, path, options);

    assert(
        response.status === expected_status,
        `Expected ${expected_status}, received ${response.status}. Response: ${JSON.stringify(response.body)}`
    );

    if (options.verify) {
        options.verify(response.body);
    }

    passed += 1;

    console.log(
        `\x1b[32mPASS\x1b[0m ${name} (${response.status})`
    );

    return response;
}

async function create_fixtures() {
    const suffix = `${Date.now()}-${crypto.randomBytes(4).toString("hex")}`;

    const password = "EduAI-Test-Password-123";

    const password_hash = await bcrypt.hash(password, 12);

    const users = await User.create([
        {
            name: "Temporary API Test Admin",
            email: `api-test-admin-${suffix}@example.test`,
            password_hash,
            role: "admin",
            account_status: "active",
            approval_status: "not_required",
            token_version: 0
        },
        {
            name: "Temporary Teacher To Approve",
            email: `api-test-approve-${suffix}@example.test`,
            password_hash,
            role: "teacher",
            account_status: "active",
            approval_status: "pending",
            token_version: 0
        },
        {
            name: "Temporary Teacher To Reject",
            email: `api-test-reject-${suffix}@example.test`,
            password_hash,
            role: "teacher",
            account_status: "active",
            approval_status: "pending",
            token_version: 0
        },
        {
            name: "Temporary API Test Student",
            email: `api-test-student-${suffix}@example.test`,
            password_hash,
            role: "student",
            account_status: "active",
            approval_status: "not_required",
            token_version: 0
        }
    ]);

    users.forEach((user) => {
        created_user_ids.push(user._id);
    });

    return {
        admin: users[0],
        teacher_approve: users[1],
        teacher_reject: users[2],
        student: users[3],
        password
    };
}

async function main() {
    try {
        assert(
            process.env.MONGO_URL,
            "MONGO_URL is missing from .env"
        );

        assert(
            process.env.JWT_SECRET,
            "JWT_SECRET is missing from .env"
        );

        assert(
            Buffer.byteLength(process.env.JWT_SECRET, "utf8") >= 32,
            "JWT_SECRET must contain at least 32 bytes"
        );

        assert(
            process.env.NODE_ENV !== "production",
            "Do not run this test script in production"
        );

        await mongoose.connect(process.env.MONGO_URL);

        console.log("Connected to MongoDB");

        const users = await create_fixtures();

        server = await new Promise((resolve, reject) => {
            const current_server = app.listen(
                0,
                "127.0.0.1",
                () => resolve(current_server)
            );

            current_server.on("error", reject);
        });

        base_url = `http://127.0.0.1:${server.address().port}`;

        const admin_jar = cookie_jar();
        const student_jar = cookie_jar();
        const no_cookie_jar = cookie_jar();

        // Login with temporary admin account.
        const admin_login = await request(
            "POST",
            "/api/users/login",
            {
                jar: admin_jar,
                body: {
                    email: users.admin.email,
                    password: users.password
                }
            }
        );

        assert(
            admin_login.status === 200,
            `Temporary admin login failed: ${JSON.stringify(admin_login.body)}`
        );

        assert(
            admin_login.body?.data?.role === "admin",
            "Temporary account is not an admin"
        );

        assert(
            admin_jar.has(access_cookie_name),
            "Admin access cookie was not set"
        );

        console.log("Temporary admin login successful\n");

        // Login with temporary student account.
        const student_login = await request(
            "POST",
            "/api/users/login",
            {
                jar: student_jar,
                body: {
                    email: users.student.email,
                    password: users.password
                }
            }
        );

        assert(
            student_login.status === 200,
            `Student login failed: ${JSON.stringify(student_login.body)}`
        );

        assert(
            student_jar.has(access_cookie_name),
            "Student access cookie was not set"
        );

        // 1. Unauthenticated request.
        await check(
            "Unauthenticated request is rejected",
            "GET",
            "/api/users/get_all_users",
            401,
            {
                jar: no_cookie_jar
            }
        );

        // 2. Student permissions.
        await check(
            "Student cannot list users",
            "GET",
            "/api/users/get_all_users",
            403,
            {
                jar: student_jar
            }
        );

        await check(
            "Student cannot approve a teacher",
            "PATCH",
            `/api/users/approve_teacher/${users.teacher_approve._id}`,
            403,
            {
                jar: student_jar
            }
        );

        // 3. Admin profile.
        await check(
            "Admin can open own profile",
            "GET",
            "/api/users/me",
            200,
            {
                jar: admin_jar,
                verify: (body) => {
                    assert(
                        body?.data?.role === "admin",
                        "Profile role is not admin"
                    );
                }
            }
        );

        // 4. Get all users.
        await check(
            "Admin can list users",
            "GET",
            "/api/users/get_all_users",
            200,
            {
                jar: admin_jar,
                verify: (body) => {
                    assert(
                        Array.isArray(body?.data?.users),
                        "Users is not an array"
                    );

                    assert(
                        body?.data?.pagination?.current_page === 1,
                        "Pagination data is incorrect"
                    );
                }
            }
        );

        // 5. Filter pending teachers.
        await check(
            "Admin can filter pending teachers",
            "GET",
            "/api/users/get_all_users?role=teacher&approval_status=pending",
            200,
            {
                jar: admin_jar,
                verify: (body) => {
                    const rows = body.data.users;

                    const ids = rows.map((user) => user._id);

                    assert(
                        ids.includes(users.teacher_approve._id.toString()),
                        "Approval teacher missing from results"
                    );

                    assert(
                        ids.includes(users.teacher_reject._id.toString()),
                        "Rejection teacher missing from results"
                    );

                    assert(
                        rows.every(
                            (user) =>
                                user.role === "teacher" &&
                                user.approval_status === "pending"
                        ),
                        "Filter returned unexpected users"
                    );
                }
            }
        );

        // 6. Invalid filters.
        await check(
            "Invalid role filter is rejected",
            "GET",
            "/api/users/get_all_users?role=superadmin",
            400,
            {
                jar: admin_jar
            }
        );

        await check(
            "Unsupported query parameter is rejected",
            "GET",
            "/api/users/get_all_users?password=test",
            400,
            {
                jar: admin_jar
            }
        );

        // 7. Approve teacher.
        await check(
            "Admin approves pending teacher",
            "PATCH",
            `/api/users/approve_teacher/${users.teacher_approve._id}`,
            200,
            {
                jar: admin_jar,
                verify: (body) => {
                    assert(
                        body?.data?.approval_status === "approved",
                        "Teacher did not become approved"
                    );
                }
            }
        );

        await check(
            "Cannot approve the same teacher twice",
            "PATCH",
            `/api/users/approve_teacher/${users.teacher_approve._id}`,
            409,
            {
                jar: admin_jar
            }
        );

        await check(
            "Cannot approve a student as a teacher",
            "PATCH",
            `/api/users/approve_teacher/${users.student._id}`,
            409,
            {
                jar: admin_jar
            }
        );

        await check(
            "Invalid user ID is rejected",
            "PATCH",
            "/api/users/approve_teacher/not-an-object-id",
            400,
            {
                jar: admin_jar
            }
        );

        await check(
            "Unknown but valid user ID returns 404",
            "PATCH",
            `/api/users/approve_teacher/${new mongoose.Types.ObjectId()}`,
            404,
            {
                jar: admin_jar
            }
        );

        // 8. Reject teacher.
        await check(
            "Reject teacher requires a reason",
            "PATCH",
            `/api/users/reject_teacher/${users.teacher_reject._id}`,
            400,
            {
                jar: admin_jar,
                body: {}
            }
        );

        await check(
            "Reject teacher refuses extra fields",
            "PATCH",
            `/api/users/reject_teacher/${users.teacher_reject._id}`,
            400,
            {
                jar: admin_jar,
                body: {
                    rejection_reason: "Incomplete qualifications",
                    role: "admin"
                }
            }
        );

        const rejection_reason =
            "Teaching qualifications are incomplete";

        await check(
            "Admin rejects teacher and saves reason",
            "PATCH",
            `/api/users/reject_teacher/${users.teacher_reject._id}`,
            200,
            {
                jar: admin_jar,
                body: {
                    rejection_reason
                },
                verify: (body) => {
                    assert(
                        body?.data?.approval_status === "rejected",
                        "Teacher did not become rejected"
                    );

                    assert(
                        body?.data?.rejection_reason === rejection_reason,
                        "Rejection reason was not saved"
                    );

                    assert(
                        body?.data?.account_status === "active",
                        "Rejecting must not suspend the account"
                    );
                }
            }
        );

        await check(
            "Cannot reject the same teacher twice",
            "PATCH",
            `/api/users/reject_teacher/${users.teacher_reject._id}`,
            409,
            {
                jar: admin_jar,
                body: {
                    rejection_reason: "Another reason"
                }
            }
        );

        // 9. Save old student tokens before suspension.
        const old_student_login = await request(
            "POST",
            "/api/users/login",
            {
                jar: student_jar,
                body: {
                    email: users.student.email,
                    password: users.password
                }
            }
        );

        assert(
            old_student_login.status === 200,
            "Could not create the student's old login tokens"
        );

        const old_access_token = student_jar.get(access_cookie_name)?.value;
        const old_refresh_token = student_jar.get(refresh_cookie_name)?.value;

        assert(
            old_access_token && old_refresh_token,
            "Student login did not return both tokens"
        );

        const old_token_jar = cookie_jar();

        old_token_jar.set(access_cookie_name, {
            value: old_access_token,
            path: cookie_paths[access_cookie_name]
        });

        old_token_jar.set(refresh_cookie_name, {
            value: old_refresh_token,
            path: cookie_paths[refresh_cookie_name]
        });

        // 10. Admin cannot suspend an admin.
        const admin_id = users.admin._id.toString();

        await check(
            "Admin cannot suspend an admin account",
            "PATCH",
            `/api/users/suspend_user/${admin_id}`,
            403,
            {
                jar: admin_jar
            }
        );

        // 11. Suspend student.
        await check(
            "Admin suspends active student",
            "PATCH",
            `/api/users/suspend_user/${users.student._id}`,
            200,
            {
                jar: admin_jar,
                verify: (body) => {
                    assert(
                        body?.data?.account_status === "suspended",
                        "Student was not suspended"
                    );
                }
            }
        );

        await check(
            "Suspended student cannot login",
            "POST",
            "/api/users/login",
            403,
            {
                jar: cookie_jar(),
                body: {
                    email: users.student.email,
                    password: users.password
                }
            }
        );

        await check(
            "Old access token is rejected while account is suspended",
            "GET",
            "/api/users/me",
            403,
            {
                jar: old_token_jar
            }
        );

        const old_refresh_jar = new Map(old_token_jar);

        await check(
            "Old refresh token is rejected after suspension",
            "POST",
            "/api/users/refresh",
            401,
            {
                jar: old_refresh_jar
            }
        );

        // 12. Filter suspended users.
        await check(
            "Admin can filter suspended users",
            "GET",
            "/api/users/get_all_users?account_status=suspended",
            200,
            {
                jar: admin_jar,
                verify: (body) => {
                    const ids = body.data.users.map((user) => user._id);

                    assert(
                        ids.includes(users.student._id.toString()),
                        "Suspended student missing from filter"
                    );
                }
            }
        );

        await check(
            "Cannot suspend the same student twice",
            "PATCH",
            `/api/users/suspend_user/${users.student._id}`,
            409,
            {
                jar: admin_jar
            }
        );

        // 13. Reactivate student.
        await check(
            "Admin reactivates suspended student",
            "PATCH",
            `/api/users/activate_user/${users.student._id}`,
            200,
            {
                jar: admin_jar,
                verify: (body) => {
                    assert(
                        body?.data?.account_status === "active",
                        "Student was not reactivated"
                    );
                }
            }
        );

        await check(
            "Cannot activate the same student twice",
            "PATCH",
            `/api/users/activate_user/${users.student._id}`,
            409,
            {
                jar: admin_jar
            }
        );

        // 14. Old tokens must remain invalid after reactivation.
        await check(
            "Old access token remains invalid after reactivation",
            "GET",
            "/api/users/me",
            401,
            {
                jar: old_token_jar
            }
        );

        await check(
            "Old refresh token remains invalid after reactivation",
            "POST",
            "/api/users/refresh",
            401,
            {
                jar: old_token_jar
            }
        );

        // 15. Student can login again after reactivation.
        const new_student_jar = cookie_jar();

        await check(
            "Reactivated student can login again",
            "POST",
            "/api/users/login",
            200,
            {
                jar: new_student_jar,
                body: {
                    email: users.student.email,
                    password: users.password
                },
                verify: (body) => {
                    assert(
                        body?.data?.role === "student",
                        "Logged-in account is not a student"
                    );
                }
            }
        );

        await check(
            "Reactivated student can access own profile",
            "GET",
            "/api/users/me",
            200,
            {
                jar: new_student_jar,
                verify: (body) => {
                    assert(
                        body?.data?.role === "student",
                        "Profile role is incorrect"
                    );
                }
            }
        );

        // 16. Activate non-existing user.
        await check(
            "Activating a non-existing user returns 404",
            "PATCH",
            `/api/users/activate_user/${new mongoose.Types.ObjectId()}`,
            404,
            {
                jar: admin_jar
            }
        );

    } catch (error) {
        failed += 1;

        console.error(
            `\x1b[31mTEST RUNNER ERROR\x1b[0m ${error.message}`
        );

    } finally {
        // Remove only the temporary users created by this script.
        if (
            created_user_ids.length > 0 &&
            mongoose.connection.readyState === 1
        ) {
            try {
                await User.deleteMany({
                    _id: {
                        $in: created_user_ids
                    }
                });

                console.log(
                    "\nTemporary test accounts removed from MongoDB"
                );

            } catch (error) {
                failed += 1;

                console.error(
                    `Cleanup failed: ${error.message}`
                );
            }
        }

        if (server) {
            await new Promise((resolve) => {
                server.close(resolve);
            });
        }

        if (mongoose.connection.readyState !== 0) {
            await mongoose.disconnect();
        }

        console.log("\n========== ADMIN USER MANAGEMENT TESTS ==========");
        console.log(`Passed: ${passed}`);
        console.log(`Failed: ${failed}`);
        console.log("=================================================");

        if (failed > 0) {
            process.exitCode = 1;
        }
    }
}

main();

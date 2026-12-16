
require("dotenv").config();
// Run from the backend project root after saving this file as:
// tests/test_eduai_student_journey.js
//
// Required .env values:
// RUN_EDUAI_E2E_TESTS=true
// EDUAI_TEST_MONGO_URL=mongodb://127.0.0.1:27017/eduai_e2e_test
// JWT_SECRET=<the same JWT secret used by the application>
//
// Optional:
// EDUAI_STUDENT_SUBSCRIPTIONS_PATH=/api/<the exact existing student subscriptions GET route>
//
// Command:
// node tests/test_eduai_student_journey.js

const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const bcrypt = require("bcrypt");
const mongoose = require("mongoose");
const fs = require("node:fs");
const path = require("node:path");

const project_root = path.resolve(__dirname, "..");

const access_cookie_name = "eduai_token";
const refresh_cookie_name = "eduai_refresh_token";

const cookie_paths = {
    [access_cookie_name]: "/api",
    [refresh_cookie_name]: "/api/users/refresh"
};

const created_user_ids = [];
const created_class_ids = [];
const created_course_ids = [];
const created_lesson_ids = [];

let User;
let Class;
let Course;
let Lesson;
let app_server;
let base_url;
let passed = 0;
let failed = 0;
let skipped = 0;
let suffix;
let test_password;
let test_users = {};
let test_class;
let test_course;
let first_lesson;
let second_lesson;

// --------------------------------------------------
// COOKIE HELPERS
// --------------------------------------------------

function create_cookie_jar() {
    return new Map();
}

function save_response_cookies(response, jar) {
    let cookie_headers = [];

    if (typeof response.headers.getSetCookie === "function") {
        cookie_headers = response.headers.getSetCookie();
    } else {
        const cookie_header = response.headers.get("set-cookie") || "";

        cookie_headers = cookie_header.split(
            /,\s*(?=eduai_(?:token|refresh_token)=)/
        );
    }

    for (const header of cookie_headers) {
        const match = header.match(
            /^(eduai_token|eduai_refresh_token)=([^;]*)/
        );

        if (!match) {
            continue;
        }

        const cookie_name = match[1];
        const cookie_value = match[2];

        if (cookie_value === "" || /Max-Age=0/i.test(header)) {
            jar.delete(cookie_name);
            continue;
        }

        jar.set(cookie_name, {
            value: cookie_value,
            path: cookie_paths[cookie_name]
        });
    }
}

function create_cookie_header(jar, request_path) {
    const cookies = [];

    for (const [cookie_name, cookie_data] of jar.entries()) {
        if (request_path.startsWith(cookie_data.path)) {
            cookies.push(`${cookie_name}=${cookie_data.value}`);
        }
    }

    return cookies.join("; ");
}

// --------------------------------------------------
// HTTP REQUEST HELPER
// --------------------------------------------------

async function send_request(method, request_path, options = {}) {
    const jar = options.jar || create_cookie_jar();
    const headers = {};

    const path_without_query = request_path.split("?")[0];

    const cookie_header = create_cookie_header(
        jar,
        path_without_query
    );

    if (cookie_header) {
        headers.Cookie = cookie_header;
    }

    const request_options = {
        method,
        headers
    };

    if (options.body !== undefined) {
        headers["Content-Type"] = "application/json";

        request_options.body = JSON.stringify(options.body);
    }

    const response = await fetch(
        `${base_url}${request_path}`,
        request_options
    );

    save_response_cookies(response, jar);

    const response_text = await response.text();

    let body = null;

    if (response_text) {
        try {
            body = JSON.parse(response_text);
        } catch (error) {
            body = response_text;
        }
    }

    return {
        status: response.status,
        body,
        jar
    };
}

// --------------------------------------------------
// TEST ASSERTIONS
// --------------------------------------------------

function assert_successful_data(body) {
    assert.equal(
        body?.success,
        true,
        "Response success must be true"
    );

    assert.ok(
        body.data !== undefined,
        "Response data is missing"
    );
}

async function expect_status(
    name,
    method,
    request_path,
    expected_status,
    options = {}
) {
    try {
        const response = await send_request(
            method,
            request_path,
            options
        );

        assert.equal(
            response.status,
            expected_status,
            `Expected HTTP ${expected_status}, received ${response.status}. Response: ${JSON.stringify(response.body)}`
        );

        if (options.verify) {
            options.verify(response.body);
        }

        passed += 1;

        console.log(
            `\x1b[32mPASS\x1b[0m ${name} (${response.status})`
        );

        return response;
    } catch (error) {
        failed += 1;

        console.log(
            `\x1b[31mFAIL\x1b[0m ${name}`
        );

        console.log(`     ${error.message}`);

        throw error;
    }
}

// --------------------------------------------------
// AUTHENTICATION HELPERS
// --------------------------------------------------

async function login_user(email, jar, label) {
    const response = await expect_status(
        `${label} can login`,
        "POST",
        "/api/users/login",
        200,
        {
            jar,
            body: {
                email,
                password: test_password
            },
            verify: (body) => {
                assert_successful_data(body);

                assert.ok(
                    body.data._id,
                    "Logged-in user ID is missing"
                );
            }
        }
    );

    assert.ok(
        jar.has(access_cookie_name),
        `${label} access cookie was not set`
    );

    assert.ok(
        jar.has(refresh_cookie_name),
        `${label} refresh cookie was not set`
    );

    return response.body.data;
}

async function register_user(role, name, email, jar) {
    const route = role === "teacher"
        ? "/api/users/register_teacher"
        : "/api/users/register_student";

    const response = await expect_status(
        `${role} can register`,
        "POST",
        route,
        201,
        {
            jar,
            body: {
                name,
                email,
                password: test_password
            },
            verify: (body) => {
                assert_successful_data(body);

                assert.equal(body.data.role, role);

                assert.equal(
                    body.data.approval_status,
                    role === "teacher" ? "pending" : "not_required"
                );
            }
        }
    );

    created_user_ids.push(response.body.data._id);

    return response.body.data;
}

// --------------------------------------------------
// CREATE TEMPORARY ADMIN
// --------------------------------------------------

async function create_test_admin() {
    const password_hash = await bcrypt.hash(
        test_password,
        12
    );

    const admin = await User.create({
        name: `Temporary E2E Admin ${suffix}`,
        email: `eduai-e2e-admin-${suffix}@example.test`,
        password_hash,
        role: "admin",
        account_status: "active",
        approval_status: "not_required",
        token_version: 0
    });

    created_user_ids.push(admin._id);

    return admin;
}

// --------------------------------------------------
// CLASS AND SUBJECT HELPERS
// --------------------------------------------------

async function create_test_class(admin_jar) {
    const response = await expect_status(
        "Admin can create a new class",
        "POST",
        "/api/classes/create_class",
        201,
        {
            jar: admin_jar,
            body: {
                name: `E2E Preparatory Class ${suffix}`,
                education_stage: "preparatory"
            },
            verify: (body) => {
                assert_successful_data(body);

                assert.ok(body.data._id);
            }
        }
    );

    created_class_ids.push(response.body.data._id);

    return response.body.data;
}


async function add_subject(admin_jar, class_id, subject_name) {
    const response = await expect_status(
        `Admin can add ${subject_name} subject`,
        "POST",
        `/api/classes/add_subject/${class_id}`,
        201,
        {
            jar: admin_jar,
            body: {
                name: subject_name
            },
            verify: (body) => {
                assert_successful_data(body);

                assert.ok(
                    body.data.subjects.some(
                        (subject) => subject.name === subject_name
                    ),
                    `${subject_name} was not added to class`
                );
            }
        }
    );

    return response.body.data.subjects.find(
        (subject) => subject.name === subject_name
    );
}


// --------------------------------------------------
// COURSE HELPER
// --------------------------------------------------

async function create_course(
    teacher_jar,
    class_id,
    subject_id
) {
    const title = `E2E Mathematics Course ${suffix}`;

    const response = await expect_status(
        "Approved teacher can create a course for the new class and subject",
        "POST",
        "/api/courses/create_course",
        201,
        {
            jar: teacher_jar,
            body: {
                title,
                description: "End-to-end course test",
                class_id,
                subject_id,
                price: 350,
                term: "First Term",
                academic_year: "2026-2027"
            },
            verify: (body) => {
                assert_successful_data(body);

                assert.equal(body.data.title, title);
                assert.equal(body.data.price, 350);
            }
        }
    );

    created_course_ids.push(response.body.data._id);

    return response.body.data;
}

// --------------------------------------------------
// LESSON HELPER
// --------------------------------------------------

async function create_lesson(
    teacher_jar,
    course_id,
    title,
    order,
    asset_id
) {
    const response = await expect_status(
        `Teacher can create lesson ${order}`,
        "POST",
        "/api/lessons/create_lesson",
        201,
        {
            jar: teacher_jar,
            body: {
                course_id,
                title,
                description: `Description for ${title}`,
                order,
                video_provider: "test_video_provider",
                video_asset_id: asset_id
            },
            verify: (body) => {
                assert_successful_data(body);

                assert.equal(body.data.title, title);
                assert.equal(body.data.order, order);

                assert.equal(
                    body.data.video_provider,
                    "test_video_provider"
                );

                assert.equal(
                    body.data.video_asset_id,
                    asset_id
                );
            }
        }
    );

    created_lesson_ids.push(response.body.data._id);

    return response.body.data;
}

// --------------------------------------------------
// PROJECT SETUP CHECKS
// --------------------------------------------------

function require_project_file(relative_path) {
    const absolute_path = path.resolve(
        project_root,
        relative_path
    );

    if (!fs.existsSync(absolute_path)) {
        throw new Error(
            `Required project file is missing: ${relative_path}`
        );
    }

    return absolute_path;
}

function verify_project_setup() {
    const required_files = [
        "src/app.js",
        "src/models/user.js",
        "src/models/class.js",
        "src/models/course.js",
        "src/models/lesson.js",
        "src/models/subscription.js",
        "src/controllers/course.controller.js",
        "src/services/course.service.js",
        "src/routes/course.router.js",
        "src/validators/course.validator.js",
        "src/controllers/lesson.controller.js",
        "src/services/lesson.service.js",
        "src/routes/lesson.router.js",
        "src/validators/lesson.validator.js",
        "src/middleware/optional_auth.middleware.js"
    ];

    required_files.forEach(require_project_file);

    const app_source = fs.readFileSync(
        require_project_file("src/app.js"),
        "utf8"
    );

    const required_mounts = [
        ["/api/users", "user.router"],
        ["/api/classes", "class.router"],
        ["/api/courses", "course.router"],
        ["/api/lessons", "lesson.router"]
    ];

    for (const [mount_path, router_name] of required_mounts) {
        if (
            !app_source.includes(mount_path) ||
            !app_source.includes(router_name)
        ) {
            throw new Error(
                `Missing app.js route registration for ${mount_path}. Register ${router_name} before running this test.`
            );
        }
    }
}

// --------------------------------------------------
// CLEANUP
// --------------------------------------------------

async function cleanup_test_data() {
    const user_ids = created_user_ids.map(
        (id) => new mongoose.Types.ObjectId(id)
    );

    const class_ids = created_class_ids.map(
        (id) => new mongoose.Types.ObjectId(id)
    );

    const course_ids = created_course_ids.map(
        (id) => new mongoose.Types.ObjectId(id)
    );

    const lesson_ids = created_lesson_ids.map(
        (id) => new mongoose.Types.ObjectId(id)
    );

    const registered_models = mongoose.models;

    if (registered_models.Lesson && lesson_ids.length) {
        await registered_models.Lesson.deleteMany({
            _id: {
                $in: lesson_ids
            }
        });
    }

    if (registered_models.Subscription && user_ids.length) {
        await registered_models.Subscription.deleteMany({
            student: {
                $in: user_ids
            }
        });
    }

    if (registered_models.Payment && user_ids.length) {
        await registered_models.Payment.deleteMany({
            student: {
                $in: user_ids
            }
        });
    }

    if (registered_models.Course && course_ids.length) {
        await registered_models.Course.deleteMany({
            _id: {
                $in: course_ids
            }
        });
    }

    if (registered_models.Class && class_ids.length) {
        await registered_models.Class.deleteMany({
            _id: {
                $in: class_ids
            }
        });
    }

    if (registered_models.User && user_ids.length) {
        await registered_models.User.deleteMany({
            _id: {
                $in: user_ids
            }
        });
    }
}

// --------------------------------------------------
// MAIN TEST FLOW
// --------------------------------------------------

async function main() {
    try {
        // --------------------------------------------------
        // 0. SAFETY CHECKS
        // --------------------------------------------------

        if (process.env.RUN_EDUAI_E2E_TESTS !== "true") {
            throw new Error(
                "Safety check: set RUN_EDUAI_E2E_TESTS=true before running. Use a dedicated disposable test database only."
            );
        }

        if (process.env.NODE_ENV === "production") {
            throw new Error(
                "EduAI end-to-end tests cannot run when NODE_ENV=production"
            );
        }

        const test_mongo_url = process.env.EDUAI_TEST_MONGO_URL;

        assert.ok(
            test_mongo_url,
            "EDUAI_TEST_MONGO_URL is required. Do not use the normal application database."
        );

        if (test_mongo_url === process.env.MONGO_URL) {
            throw new Error(
                "EDUAI_TEST_MONGO_URL must not be exactly the same as MONGO_URL. Use a separate disposable test database."
            );
        }

        assert.ok(
            process.env.JWT_SECRET,
            "JWT_SECRET is missing from .env"
        );

        assert.ok(
            Buffer.byteLength(process.env.JWT_SECRET, "utf8") >= 32,
            "JWT_SECRET must contain at least 32 bytes"
        );

        verify_project_setup();

        suffix = `${Date.now()}-${crypto.randomBytes(4).toString("hex")}`;

        test_password = `EduAI-E2E-${crypto.randomBytes(8).toString("hex")}A1`;

        // --------------------------------------------------
        // 1. CONNECT TO TEST DATABASE
        // --------------------------------------------------

        await mongoose.connect(test_mongo_url, {
            serverSelectionTimeoutMS: 10000
        });

        if (!mongoose.connection.name.toLowerCase().includes("test")) {
            throw new Error(
                `Unsafe test database name: ${mongoose.connection.name}. The database name must include the word "test".`
            );
        }

        User = require("../src/models/user");
        Class = require("../src/models/class");
        Course = require("../src/models/course");
        Lesson = require("../src/models/lesson");

        await User.init();
        await Class.init();
        await Course.init();
        await Lesson.init();

        // Load the actual Express application only after connecting
        // to the disposable test database.
        const app = require("../src/app");

        if (mongoose.models.Subscription) {
            await mongoose.models.Subscription.init();
        }

        app_server = await new Promise((resolve, reject) => {
            const current_server = app.listen(
                0,
                "127.0.0.1",
                () => resolve(current_server)
            );

            current_server.on("error", reject);
        });

        base_url = `http://127.0.0.1:${app_server.address().port}`;

        console.log("\nEduAI API End-to-End Test");
        console.log(`Test database: ${mongoose.connection.name}`);
        console.log("Temporary API server started\n");

        // --------------------------------------------------
        // 2. CREATE TEMPORARY ADMIN AND LOGIN
        // --------------------------------------------------

        const admin = await create_test_admin();

        const admin_jar = create_cookie_jar();
        const teacher_jar = create_cookie_jar();
        const student_jar = create_cookie_jar();
        const guest_jar = create_cookie_jar();

        await login_user(
            admin.email,
            admin_jar,
            "Temporary admin"
        );

        await expect_status(
            "Admin profile shows admin role",
            "GET",
            "/api/users/me",
            200,
            {
                jar: admin_jar,
                verify: (body) => {
                    assert_successful_data(body);

                    assert.equal(body.data.role, "admin");
                }
            }
        );

        await expect_status(
            "Admin can list users",
            "GET",
            "/api/users/get_all_users?page=1&limit=100",
            200,
            {
                jar: admin_jar,
                verify: (body) => {
                    assert.ok(Array.isArray(body.data.users));
                }
            }
        );

        // --------------------------------------------------
        // 3. TEACHER REGISTRATION AND LOGIN
        // --------------------------------------------------

        test_users.teacher = await register_user(
            "teacher",
            `E2E Teacher ${suffix}`,
            `eduai-e2e-teacher-${suffix}@example.test`,
            teacher_jar
        );

        teacher_jar.clear();

        await login_user(
            test_users.teacher.email,
            teacher_jar,
            "Pending teacher"
        );

        await expect_status(
            "Pending teacher profile shows pending approval",
            "GET",
            "/api/users/me",
            200,
            {
                jar: teacher_jar,
                verify: (body) => {
                    assert.equal(body.data.role, "teacher");

                    assert.equal(
                        body.data.approval_status,
                        "pending"
                    );
                }
            }
        );

        // --------------------------------------------------
        // 4. STUDENT REGISTRATION AND LOGIN
        // --------------------------------------------------

        test_users.student = await register_user(
            "student",
            `E2E Student ${suffix}`,
            `eduai-e2e-student-${suffix}@example.test`,
            student_jar
        );

        student_jar.clear();

        await login_user(
            test_users.student.email,
            student_jar,
            "Student"
        );

        await expect_status(
            "Student profile shows student role",
            "GET",
            "/api/users/me",
            200,
            {
                jar: student_jar,
                verify: (body) => {
                    assert.equal(body.data.role, "student");

                    assert.equal(
                        body.data.approval_status,
                        "not_required"
                    );
                }
            }
        );

        await expect_status(
            "Admin can filter teacher accounts by pending approval",
            "GET",
            "/api/users/get_all_users?page=1&limit=100&role=teacher&approval_status=pending",
            200,
            {
                jar: admin_jar,
                verify: (body) => {
                    assert.ok(Array.isArray(body.data.users));

                    assert.ok(
                        body.data.users.some(
                            (item) => item._id === test_users.teacher._id
                        )
                    );
                }
            }
        );

        // --------------------------------------------------
        // 5. ROLE ACCESS BEFORE ADMIN APPROVAL
        // --------------------------------------------------

        await expect_status(
            "Pending teacher cannot create a course",
            "POST",
            "/api/courses/create_course",
            403,
            {
                jar: teacher_jar,
                body: {
                    title: "Must Be Rejected",
                    description: "Pending teacher test",
                    class_id: new mongoose.Types.ObjectId().toString(),
                    subject_id: new mongoose.Types.ObjectId().toString(),
                    price: 100
                }
            }
        );

        await expect_status(
            "Student cannot create a course",
            "POST",
            "/api/courses/create_course",
            403,
            {
                jar: student_jar,
                body: {
                    title: "Student Course",
                    description: "Must be rejected",
                    class_id: new mongoose.Types.ObjectId().toString(),
                    subject_id: new mongoose.Types.ObjectId().toString(),
                    price: 100
                }
            }
        );

        await expect_status(
            "Student cannot create a class",
            "POST",
            "/api/classes/create_class",
            403,
            {
                jar: student_jar,
                body: {
                    name: `Student Class ${suffix}`,
                    education_stage: "preparatory"
                }
            }
        );

        await expect_status(
            "Student cannot approve a teacher",
            "PATCH",
            `/api/users/approve_teacher/${test_users.teacher._id}`,
            403,
            {
                jar: student_jar
            }
        );

        // --------------------------------------------------
        // 6. ADMIN APPROVES TEACHER
        // --------------------------------------------------

        await expect_status(
            "Admin can approve the registered teacher",
            "PATCH",
            `/api/users/approve_teacher/${test_users.teacher._id}`,
            200,
            {
                jar: admin_jar,
                verify: (body) => {
                    assert.equal(body.data.role, "teacher");

                    assert.equal(
                        body.data.approval_status,
                        "approved"
                    );
                }
            }
        );

        // Re-login after approval in case token_version was changed.
        teacher_jar.clear();

        await login_user(
            test_users.teacher.email,
            teacher_jar,
            "Approved teacher"
        );

        await expect_status(
            "Approved teacher profile shows approved status",
            "GET",
            "/api/users/me",
            200,
            {
                jar: teacher_jar,
                verify: (body) => {
                    assert.equal(
                        body.data.approval_status,
                        "approved"
                    );
                }
            }
        );

        // --------------------------------------------------
        // 7. ADMIN CREATES CLASS AND SUBJECTS
        // --------------------------------------------------

        test_class = await create_test_class(admin_jar);

        const mathematics_subject = await add_subject(
            admin_jar,
            test_class._id,
            `Mathematics ${suffix}`
        );

        const science_subject = await add_subject(
            admin_jar,
            test_class._id,
            `Science ${suffix}`
        );

        await expect_status(
            "Admin can view the created class and subjects",
            "GET",
            `/api/classes/admin/get_all_classes?education_stage=preparatory`,
            200,
            {
                jar: admin_jar,
                verify: (body) => {
                    assert.ok(
                        body.data.some(
                            (item) => item._id === test_class._id
                        ),
                        "Created class is missing from admin class list"
                    );
                }
            }
        );

        await expect_status(
            "Student can view public classes and active subjects",
            "GET",
            "/api/classes/get_all_classes?education_stage=preparatory",
            200,
            {
                jar: guest_jar,
                verify: (body) => {
                    const found_class = body.data.find(
                        (item) => item._id === test_class._id
                    );

                    assert.ok(
                        found_class,
                        "Created class is not public"
                    );

                    assert.ok(
                        found_class.subjects.some(
                            (item) => item._id === mathematics_subject._id
                        ),
                        "Mathematics subject is not public"
                    );

                    assert.ok(
                        found_class.subjects.some(
                            (item) => item._id === science_subject._id
                        ),
                        "Science subject is not public"
                    );
                }
            }
        );

        await expect_status(
            "Student can view class details",
            "GET",
            `/api/classes/get_class/${test_class._id}`,
            200,
            {
                jar: guest_jar
            }
        );

        // --------------------------------------------------
        // 8. TEACHER CREATES COURSE AND USES COURSE APIs
        // --------------------------------------------------

        test_course = await create_course(
            teacher_jar,
            test_class._id,
            mathematics_subject._id
        );

        await expect_status(
            "Teacher can list own courses",
            "GET",
            "/api/courses/get_my_courses?page=1&limit=50",
            200,
            {
                jar: teacher_jar,
                verify: (body) => {
                    assert.ok(
                        Array.isArray(body.data.courses)
                    );

                    assert.ok(
                        body.data.courses.some(
                            (item) => item._id === test_course._id
                        )
                    );
                }
            }
        );

        await expect_status(
            "Teacher can view own course details",
            "GET",
            `/api/courses/get_my_course/${test_course._id}`,
            200,
            {
                jar: teacher_jar,
                verify: (body) => {
                    assert.equal(
                        body.data._id,
                        test_course._id
                    );
                }
            }
        );

        await expect_status(
            "Teacher can update own course title and description",
            "PATCH",
            `/api/courses/update_course/${test_course._id}`,
            200,
            {
                jar: teacher_jar,
                body: {
                    title: `Updated E2E Course ${suffix}`,
                    description: "Updated by the E2E teacher"
                },
                verify: (body) => {
                    assert.equal(
                        body.data.title,
                        `Updated E2E Course ${suffix}`
                    );
                }
            }
        );

        await expect_status(
            "Student cannot access teacher's own-course endpoint",
            "GET",
            `/api/courses/get_my_course/${test_course._id}`,
            403,
            {
                jar: student_jar
            }
        );

        await expect_status(
            "Public visitor can list courses by class and subject",
            "GET",
            `/api/courses/get_all_courses?class_id=${test_class._id}&subject_id=${mathematics_subject._id}`,
            200,
            {
                jar: guest_jar,
                verify: (body) => {
                    assert.ok(
                        Array.isArray(body.data.courses)
                    );

                    assert.ok(
                        body.data.courses.some(
                            (item) => item._id === test_course._id
                        )
                    );
                }
            }
        );

        await expect_status(
            "Student can view the public course details",
            "GET",
            `/api/courses/get_course/${test_course._id}`,
            200,
            {
                jar: student_jar,
                verify: (body) => {
                    assert.equal(
                        body.data._id,
                        test_course._id
                    );
                }
            }
        );

        await expect_status(
            "Public users can find teachers for the selected class and subject",
            "GET",
            `/api/courses/get_teachers_by_class_subject?class_id=${test_class._id}&subject_id=${mathematics_subject._id}`,
            200,
            {
                jar: guest_jar,
                verify: (body) => {
                    assert.ok(Array.isArray(body.data));

                    assert.ok(
                        body.data.some(
                            (item) => item._id === test_users.teacher._id
                        )
                    );
                }
            }
        );

        await expect_status(
            "Student cannot update a course",
            "PATCH",
            `/api/courses/update_course/${test_course._id}`,
            403,
            {
                jar: student_jar,
                body: {
                    title: "Unauthorized Student Update"
                }
            }
        );

        await expect_status(
            "Admin can list all courses",
            "GET",
            "/api/courses/admin/get_all_courses?page=1&limit=50",
            200,
            {
                jar: admin_jar,
                verify: (body) => {
                    assert.ok(
                        Array.isArray(body.data.courses)
                    );

                    assert.ok(
                        body.data.courses.some(
                            (item) => item._id === test_course._id
                        )
                    );
                }
            }
        );

        await expect_status(
            "Admin can view course details",
            "GET",
            `/api/courses/admin/get_course/${test_course._id}`,
            200,
            {
                jar: admin_jar,
                verify: (body) => {
                    assert.equal(
                        body.data._id,
                        test_course._id
                    );
                }
            }
        );

        // --------------------------------------------------
        // 9. TEACHER CREATES AND MANAGES LESSONS
        // --------------------------------------------------

        first_lesson = await create_lesson(
            teacher_jar,
            test_course._id,
            "Free Preview Lesson",
            1,
            `test-free-${suffix}`
        );

        second_lesson = await create_lesson(
            teacher_jar,
            test_course._id,
            "Paid Lesson",
            2,
            `test-paid-${suffix}`
        );

        await expect_status(
            "Teacher cannot create two lessons with the same order",
            "POST",
            "/api/lessons/create_lesson",
            409,
            {
                jar: teacher_jar,
                body: {
                    course_id: test_course._id,
                    title: "Duplicate Order Lesson",
                    description: "Duplicate order test",
                    order: 1,
                    video_provider: "test_video_provider",
                    video_asset_id: `duplicate-${suffix}`
                }
            }
        );

        await expect_status(
            "Teacher can list all own course lessons",
            "GET",
            `/api/lessons/get_my_course_lessons/${test_course._id}`,
            200,
            {
                jar: teacher_jar,
                verify: (body) => {
                    assert.equal(body.data.length, 2);

                    assert.equal(body.data[0].is_free, true);
                    assert.equal(body.data[1].is_free, false);
                }
            }
        );

        await expect_status(
            "Teacher can view own lesson details",
            "GET",
            `/api/lessons/get_my_lesson/${second_lesson._id}`,
            200,
            {
                jar: teacher_jar,
                verify: (body) => {
                    assert.equal(
                        body.data._id,
                        second_lesson._id
                    );

                    assert.equal(
                        body.data.video_asset_id,
                        second_lesson.video_asset_id
                    );
                }
            }
        );

        await expect_status(
            "Teacher can update own lesson metadata",
            "PATCH",
            `/api/lessons/update_lesson/${second_lesson._id}`,
            200,
            {
                jar: teacher_jar,
                body: {
                    title: "Updated Paid Lesson",
                    description: "Updated lesson description"
                },
                verify: (body) => {
                    assert.equal(
                        body.data.title,
                        "Updated Paid Lesson"
                    );
                }
            }
        );

        await expect_status(
            "Teacher cannot change the paid lesson order to a duplicate order",
            "PATCH",
            `/api/lessons/update_lesson_order/${second_lesson._id}`,
            409,
            {
                jar: teacher_jar,
                body: {
                    order: 1
                }
            }
        );

        await expect_status(
            "Teacher can change the paid lesson order to an unused order",
            "PATCH",
            `/api/lessons/update_lesson_order/${second_lesson._id}`,
            200,
            {
                jar: teacher_jar,
                body: {
                    order: 3
                },
                verify: (body) => {
                    assert.equal(body.data.order, 3);
                    assert.equal(body.data.is_free, false);
                }
            }
        );

        await expect_status(
            "Teacher cannot archive the free preview lesson",
            "PATCH",
            `/api/lessons/archive_lesson/${first_lesson._id}`,
            409,
            {
                jar: teacher_jar
            }
        );

        await expect_status(
            "Teacher can archive a paid lesson",
            "PATCH",
            `/api/lessons/archive_lesson/${second_lesson._id}`,
            200,
            {
                jar: teacher_jar
            }
        );

        await expect_status(
            "Teacher can restore an archived lesson",
            "PATCH",
            `/api/lessons/restore_lesson/${second_lesson._id}`,
            200,
            {
                jar: teacher_jar
            }
        );

        // --------------------------------------------------
        // 10. STUDENT / GUEST LESSON LIST AND PLAYBACK
        // --------------------------------------------------

        await expect_status(
            "Guest can list public course lessons",
            "GET",
            `/api/lessons/get_course_lessons/${test_course._id}`,
            200,
            {
                jar: guest_jar,
                verify: (body) => {
                    assert.equal(body.data.length, 2);

                    const free_lesson = body.data.find(
                        (item) => item._id === first_lesson._id
                    );

                    const paid_lesson = body.data.find(
                        (item) => item._id === second_lesson._id
                    );

                    assert.ok(free_lesson);
                    assert.ok(paid_lesson);

                    assert.equal(free_lesson.is_free, true);
                    assert.equal(free_lesson.can_watch, true);

                    assert.equal(paid_lesson.is_free, false);
                    assert.equal(paid_lesson.can_watch, false);

                    assert.equal(
                        paid_lesson.video_asset_id,
                        undefined
                    );
                }
            }
        );

        await expect_status(
            "Student can list lessons but paid lesson remains locked without a subscription",
            "GET",
            `/api/lessons/get_course_lessons/${test_course._id}`,
            200,
            {
                jar: student_jar,
                verify: (body) => {
                    const paid_lesson = body.data.find(
                        (item) => item._id === second_lesson._id
                    );

                    assert.ok(paid_lesson);

                    assert.equal(
                        paid_lesson.can_watch,
                        false
                    );
                }
            }
        );

        // --------------------------------------------------
        // 11. FREE VIDEO PLAYBACK
        // --------------------------------------------------

        await expect_status(
            "Guest can request playback data for the free first lesson",
            "GET",
            `/api/lessons/get_lesson_playback/${first_lesson._id}`,
            200,
            {
                jar: guest_jar,
                verify: (body) => {
                    assert_successful_data(body);

                    assert.equal(body.data.is_free, true);

                    assert.equal(
                        body.data.video_provider,
                        "test_video_provider"
                    );

                    assert.equal(
                        body.data.video_asset_id,
                        first_lesson.video_asset_id
                    );
                }
            }
        );

        // --------------------------------------------------
        // 12. PAID VIDEO ACCESS DENIAL
        // --------------------------------------------------

        await expect_status(
            "Guest cannot request playback data for a paid lesson",
            "GET",
            `/api/lessons/get_lesson_playback/${second_lesson._id}`,
            401,
            {
                jar: guest_jar
            }
        );

        await expect_status(
            "Registered student cannot watch a paid lesson without an active subscription",
            "GET",
            `/api/lessons/get_lesson_playback/${second_lesson._id}`,
            403,
            {
                jar: student_jar
            }
        );

        await expect_status(
            "Registered student can request playback data for the free lesson",
            "GET",
            `/api/lessons/get_lesson_playback/${first_lesson._id}`,
            200,
            {
                jar: student_jar,
                verify: (body) => {
                    assert.equal(body.data.is_free, true);

                    assert.equal(
                        body.data.video_asset_id,
                        first_lesson.video_asset_id
                    );
                }
            }
        );

        // --------------------------------------------------
        // 13. STUDENT ROLE RESTRICTIONS
        // --------------------------------------------------

        await expect_status(
            "Student cannot access teacher lesson-management endpoint",
            "GET",
            `/api/lessons/get_my_lesson/${second_lesson._id}`,
            403,
            {
                jar: student_jar
            }
        );

        await expect_status(
            "Student cannot create a lesson",
            "POST",
            "/api/lessons/create_lesson",
            403,
            {
                jar: student_jar,
                body: {
                    course_id: test_course._id,
                    title: "Student Lesson",
                    order: 4,
                    video_provider: "test_video_provider",
                    video_asset_id: "student-created-asset"
                }
            }
        );

        // --------------------------------------------------
        // 14. OPTIONAL SUBSCRIPTION GET ENDPOINT
        // --------------------------------------------------

        const subscriptions_path = process.env.EDUAI_STUDENT_SUBSCRIPTIONS_PATH;

        if (subscriptions_path) {
            if (!subscriptions_path.startsWith("/api/")) {
                throw new Error(
                    "EDUAI_STUDENT_SUBSCRIPTIONS_PATH must start with /api/"
                );
            }

            await expect_status(
                "Student can access configured subscription read endpoint",
                "GET",
                subscriptions_path,
                200,
                {
                    jar: student_jar,
                    verify: (body) => {
                        assert_successful_data(body);
                    }
                }
            );
        } else {
            skipped += 1;

            console.log(
                "\x1b[33mSKIP\x1b[0m Subscription GET endpoint: set EDUAI_STUDENT_SUBSCRIPTIONS_PATH to its exact route to include it"
            );
        }

        // --------------------------------------------------
        // 15. PAID PLAYBACK SUCCESS IS NOT TESTED YET
        // --------------------------------------------------

        // The script intentionally does not create a Subscription document directly.
        // A real subscription must be created only after a verified successful payment webhook.

        skipped += 1;

        console.log(
            "\x1b[33mSKIP\x1b[0m Paid playback success: requires the real Payment API + verified payment webhook + Subscription creation"
        );

        console.log(
            "\nEnd-to-end flow reached the unpaid student playback-denial checks."
        );

    } catch (error) {
        if (failed === 0) {
            failed += 1;
        }

        console.error(
            "\nEnd-to-end test stopped:",
            error.message
        );

        process.exitCode = 1;

    } finally {
        // --------------------------------------------------
        // STOP TEMPORARY SERVER
        // --------------------------------------------------

        if (app_server) {
            await new Promise((resolve) => {
                app_server.close(resolve);
            });
        }

        // --------------------------------------------------
        // DELETE TEST DATA
        // --------------------------------------------------

        if (mongoose.connection.readyState === 1) {
            try {
                await cleanup_test_data();
            } catch (cleanup_error) {
                console.error(
                    "Test-data cleanup failed:",
                    cleanup_error.message
                );

                process.exitCode = 1;
            }
        }

        if (mongoose.connection.readyState !== 0) {
            await mongoose.disconnect();
        }

        // --------------------------------------------------
        // FINAL REPORT
        // --------------------------------------------------

        console.log("\n----------------------------------------");
        console.log(`Passed:  ${passed}`);
        console.log(`Failed:  ${failed}`);
        console.log(`Skipped: ${skipped}`);
        console.log(`Total:   ${passed + failed + skipped}`);
        console.log("----------------------------------------\n");
    }
}

main();

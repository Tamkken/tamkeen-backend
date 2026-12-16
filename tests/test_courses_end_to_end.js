
require("dotenv").config();

const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const bcrypt = require("bcrypt");
const mongoose = require("mongoose");
const fs = require("node:fs");
const path = require("node:path");

const User = require("../src/models/user");
const Class = require("../src/models/class");
let Course;

const access_cookie_name = "eduai_token";
const refresh_cookie_name = "eduai_refresh_token";

const cookie_paths = {
    [access_cookie_name]: "/api",
    [refresh_cookie_name]: "/api/users/refresh"
};

const created_user_ids = [];
const created_class_ids = [];
const created_course_ids = [];

let app;
let server;
let base_url;
let passed = 0;
let failed = 0;
let skipped = 0;
let test_users;
let test_classes;
let test_courses;

function create_cookie_jar() {
    return new Map();
}

function save_response_cookies(response, jar) {
    let cookie_headers = [];

    if (typeof response.headers.getSetCookie === "function") {
        cookie_headers = response.headers.getSetCookie();
    } else {
        const combined_header = response.headers.get("set-cookie") || "";

        cookie_headers = combined_header.split(
            /,\s*(?=eduai_token=|eduai_refresh_token=)/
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

async function send_request(method, request_path, options = {}) {
    const jar = options.jar || create_cookie_jar();
    const headers = {};
    const path_without_query = request_path.split("?")[0];
    const cookie_header = create_cookie_header(jar, path_without_query);

    if (cookie_header) {
        headers.Cookie = cookie_header;
    }

    const request_options = {
        method,
        headers,
        signal: AbortSignal.timeout(15000)
    };

    if (options.body !== undefined) {
        headers["Content-Type"] = "application/json";
        request_options.body = JSON.stringify(options.body);
    }

    const response = await fetch(`${base_url}${request_path}`, request_options);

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

async function run_test(name, test_function) {
    try {
        const result = await test_function();

        passed += 1;

        console.log(`\x1b[32mPASS\x1b[0m ${name}`);

        return {
            success: true,
            result
        };
    } catch (error) {
        failed += 1;

        console.log(`\x1b[31mFAIL\x1b[0m ${name}`);
        console.log(`     ${error.message}`);

        return {
            success: false,
            result: null
        };
    }
}

async function expect_status(name, method, request_path, expected_status, options = {}) {
    return await run_test(name, async () => {
        const response = await send_request(method, request_path, options);

        assert.equal(
            response.status,
            expected_status,
            `Expected HTTP ${expected_status}, received ${response.status}. Response: ${JSON.stringify(response.body)}`
        );

        if (options.verify) {
            options.verify(response.body);
        }

        return response;
    });
}

function must_succeed(test_result, message) {
    if (!test_result || !test_result.success) {
        throw new Error(message);
    }

    return test_result.result;
}

function assert_successful_data(body) {
    assert.equal(body?.success, true, "Response success must be true");
    assert.ok(body.data !== undefined, "Response data is missing");
}

function create_test_user_data(name, email, password_hash, role, approval_status) {
    return {
        name,
        email,
        password_hash,
        role,
        account_status: "active",
        approval_status,
        token_version: 0
    };
}

async function create_test_users() {
    const suffix = `${Date.now()}-${crypto.randomBytes(5).toString("hex")}`;
    const password = `CourseTest-${crypto.randomBytes(8).toString("hex")}A1`;

    const password_hash = await bcrypt.hash(password, 12);

    const users = await User.create([
        create_test_user_data(
            "Temporary Course Test Admin",
            `course-admin-${suffix}@example.test`,
            password_hash,
            "admin",
            "not_required"
        ),
        create_test_user_data(
            "Temporary Course Test Teacher One",
            `course-teacher-one-${suffix}@example.test`,
            password_hash,
            "teacher",
            "pending"
        ),
        create_test_user_data(
            "Temporary Course Test Teacher Two",
            `course-teacher-two-${suffix}@example.test`,
            password_hash,
            "teacher",
            "pending"
        ),
        create_test_user_data(
            "Temporary Course Test Student",
            `course-student-${suffix}@example.test`,
            password_hash,
            "student",
            "not_required"
        )
    ]);

    users.forEach((user) => created_user_ids.push(user._id));

    return {
        suffix,
        password,
        admin: users[0],
        teacher_one: users[1],
        teacher_two: users[2],
        student: users[3]
    };
}

async function login_user(user, jar, label) {
    const response = await send_request("POST", "/api/users/login", {
        jar,
        body: {
            email: user.email,
            password: test_users.password
        }
    });

    assert.equal(
        response.status,
        200,
        `${label} login failed: ${JSON.stringify(response.body)}`
    );

    assert.ok(jar.has(access_cookie_name), `${label} access cookie was not set`);
    assert.ok(jar.has(refresh_cookie_name), `${label} refresh cookie was not set`);

    return response;
}

async function create_class_as_admin(name, subjects, education_stage, admin_jar) {
    const response = await send_request("POST", "/api/classes/create_class", {
        jar: admin_jar,
        body: {
            name,
            education_stage,
            subjects: subjects.map((subject_name) => ({ name: subject_name }))
        }
    });

    assert.equal(
        response.status,
        201,
        `Could not create test class: ${JSON.stringify(response.body)}`
    );

    const class_data = response.body.data;

    assert.ok(class_data?._id, "Created class ID is missing");
    assert.ok(Array.isArray(class_data.subjects), "Created class subjects are missing");

    created_class_ids.push(class_data._id);

    return class_data;
}

async function create_course_as_teacher(teacher_jar, class_id, subject_id, title, extra = {}) {
    const response = await send_request("POST", "/api/courses/create_course", {
        jar: teacher_jar,
        body: {
            title,
            description: `Automated test description for ${title}`,
            class_id,
            subject_id,
            price: 300,
            ...extra
        }
    });

    // Track successful creations immediately so cleanup still removes them
    // even if a later response assertion fails.
    if (response.status === 201 && response.body?.data?._id) {
        created_course_ids.push(response.body.data._id);
    }

    return response;
}

function build_valid_course_body(class_id, subject_id, suffix, extra = {}) {
    return {
        title: `Test Course ${suffix}`,
        description: `Course description for ${suffix}`,
        class_id,
        subject_id,
        price: 300,
        ...extra
    };
}

async function main() {
    try {
        if (process.env.RUN_COURSE_API_TESTS !== "true") {
            throw new Error(
                "Safety check failed. Set RUN_COURSE_API_TESTS=true and use a development/test database."
            );
        }

        if (process.env.NODE_ENV === "production") {
            throw new Error("Do not run Courses API tests when NODE_ENV=production");
        }

        assert.ok(process.env.MONGO_URL, "MONGO_URL is missing from .env");
        assert.ok(process.env.JWT_SECRET, "JWT_SECRET is missing from .env");

        assert.ok(
            Buffer.byteLength(process.env.JWT_SECRET, "utf8") >= 32,
            "JWT_SECRET must contain at least 32 bytes"
        );

        const required_files = [
            "../src/models/course.js",
            "../src/controllers/course.controller.js",
            "../src/services/course.service.js",
            "../src/routes/course.router.js",
            "../src/validators/course.validator.js"
        ];

        for (const relative_path of required_files) {
            if (!fs.existsSync(path.resolve(__dirname, relative_path))) {
                throw new Error(`Missing required file: ${relative_path}`);
            }
        }

        Course = require("../src/models/course");

        const app_source_path = path.resolve(__dirname, "../src/app.js");
        const app_source = fs.readFileSync(app_source_path, "utf8");

        if (
            !app_source.includes("course.router") ||
            !app_source.includes("/api/courses")
        ) {
            throw new Error(
                "Courses router is not mounted at /api/courses in src/app.js"
            );
        }

        await mongoose.connect(process.env.MONGO_URL);

        await User.init();
        await Class.init();
        await Course.init();

        app = require("../src/app");

        server = await new Promise((resolve, reject) => {
            const current_server = app.listen(0, "127.0.0.1", () => {
                resolve(current_server);
            });

            current_server.on("error", reject);
        });

        base_url = `http://127.0.0.1:${server.address().port}`;

        console.log("Connected to MongoDB");
        console.log("Temporary Express server started");
        console.log("Creating temporary test accounts...\n");

        test_users = await create_test_users();

        const admin_jar = create_cookie_jar();
        const teacher_one_jar = create_cookie_jar();
        const teacher_two_jar = create_cookie_jar();
        const student_jar = create_cookie_jar();
        const no_auth_jar = create_cookie_jar();

        await login_user(test_users.admin, admin_jar, "Admin");
        await login_user(test_users.teacher_one, teacher_one_jar, "Teacher one");
        await login_user(test_users.teacher_two, teacher_two_jar, "Teacher two");
        await login_user(test_users.student, student_jar, "Student");

        console.log("Temporary accounts authenticated\n");

        // --------------------------------------------------
        // 1. AUTHENTICATION AND ROLE AUTHORIZATION
        // --------------------------------------------------

        await expect_status(
            "Public course list does not require login",
            "GET",
            "/api/courses/get_all_courses",
            200,
            {
                jar: no_auth_jar,
                verify: (body) => {
                    assert_successful_data(body);
                    assert.ok(Array.isArray(body.data.courses));
                }
            }
        );

        await expect_status(
            "Unauthenticated user cannot create a course",
            "POST",
            "/api/courses/create_course",
            401,
            {
                jar: no_auth_jar,
                body: {}
            }
        );

        await expect_status(
            "Student cannot create a course",
            "POST",
            "/api/courses/create_course",
            403,
            {
                jar: student_jar,
                body: {}
            }
        );

        await expect_status(
            "Admin cannot use teacher create-course endpoint",
            "POST",
            "/api/courses/create_course",
            403,
            {
                jar: admin_jar,
                body: {}
            }
        );

        await expect_status(
            "Pending teacher cannot create a course before approval",
            "POST",
            "/api/courses/create_course",
            403,
            {
                jar: teacher_one_jar,
                body: {}
            }
        );

        await expect_status(
            "Student cannot open teacher course list",
            "GET",
            "/api/courses/get_my_courses",
            403,
            { jar: student_jar }
        );

        await expect_status(
            "Teacher cannot open admin course list",
            "GET",
            "/api/courses/admin/get_all_courses",
            403,
            { jar: teacher_one_jar }
        );

        await expect_status(
            "Student cannot open admin course details",
            "GET",
            `/api/courses/admin/get_course/${new mongoose.Types.ObjectId()}`,
            403,
            { jar: student_jar }
        );

        // --------------------------------------------------
        // 2. ADMIN APPROVES TEST TEACHERS
        // --------------------------------------------------

        await expect_status(
            "Admin approves first test teacher",
            "PATCH",
            `/api/users/approve_teacher/${test_users.teacher_one._id}`,
            200,
            { jar: admin_jar }
        );

        await expect_status(
            "Admin approves second test teacher",
            "PATCH",
            `/api/users/approve_teacher/${test_users.teacher_two._id}`,
            200,
            { jar: admin_jar }
        );

        // Refresh the teacher cookies after the approval workflow.
        teacher_one_jar.clear();
        teacher_two_jar.clear();

        await login_user(test_users.teacher_one, teacher_one_jar, "Approved teacher one");
        await login_user(test_users.teacher_two, teacher_two_jar, "Approved teacher two");

        await expect_status(
            "Approved teacher profile shows approved status",
            "GET",
            "/api/users/me",
            200,
            {
                jar: teacher_one_jar,
                verify: (body) => {
                    assert.equal(body.data.role, "teacher");
                    assert.equal(body.data.approval_status, "approved");
                }
            }
        );

        // --------------------------------------------------
        // 3. CREATE REAL TEST CLASSES THROUGH CLASSES API
        // --------------------------------------------------

        test_classes = {};

        test_classes.class_one = await create_class_as_admin(
            `Course Test Primary ${test_users.suffix}`,
            ["Arabic", "Mathematics"],
            "primary",
            admin_jar
        );

        test_classes.class_two = await create_class_as_admin(
            `Course Test Preparatory ${test_users.suffix}`,
            ["Science"],
            "preparatory",
            admin_jar
        );

        const class_one_id = test_classes.class_one._id;
        const class_two_id = test_classes.class_two._id;
        const arabic_subject_id = test_classes.class_one.subjects[0]._id;
        const mathematics_subject_id = test_classes.class_one.subjects[1]._id;
        const science_subject_id = test_classes.class_two.subjects[0]._id;

        await expect_status(
            "Newly created class is available in public catalog",
            "GET",
            `/api/classes/get_class/${class_one_id}`,
            200,
            {
                verify: (body) => {
                    assert.equal(body.data._id, class_one_id);
                    assert.ok(body.data.subjects.some((item) => item._id === arabic_subject_id));
                }
            }
        );

        // --------------------------------------------------
        // 4. COURSE CREATE VALIDATION AND MASS ASSIGNMENT
        // --------------------------------------------------

        const valid_create_body = build_valid_course_body(
            class_one_id,
            arabic_subject_id,
            test_users.suffix
        );

        await expect_status(
            "Create course rejects client-supplied teacher_id",
            "POST",
            "/api/courses/create_course",
            400,
            {
                jar: teacher_one_jar,
                body: { ...valid_create_body, teacher_id: test_users.admin._id.toString() }
            }
        );

        await expect_status(
            "Create course rejects client-supplied teacher field",
            "POST",
            "/api/courses/create_course",
            400,
            {
                jar: teacher_one_jar,
                body: { ...valid_create_body, teacher: test_users.admin._id.toString() }
            }
        );

        await expect_status(
            "Create course rejects client-supplied is_active",
            "POST",
            "/api/courses/create_course",
            400,
            {
                jar: teacher_one_jar,
                body: { ...valid_create_body, is_active: false }
            }
        );

        await expect_status(
            "Create course rejects client-supplied status",
            "POST",
            "/api/courses/create_course",
            400,
            {
                jar: teacher_one_jar,
                body: { ...valid_create_body, status: "approved" }
            }
        );

        await expect_status(
            "Create course rejects missing title",
            "POST",
            "/api/courses/create_course",
            400,
            {
                jar: teacher_one_jar,
                body: {
                    description: "Description",
                    class_id: class_one_id,
                    subject_id: arabic_subject_id,
                    price: 300
                }
            }
        );

        await expect_status(
            "Create course rejects empty title",
            "POST",
            "/api/courses/create_course",
            400,
            {
                jar: teacher_one_jar,
                body: { ...valid_create_body, title: "   " }
            }
        );

        await expect_status(
            "Create course rejects title longer than 150 characters",
            "POST",
            "/api/courses/create_course",
            400,
            {
                jar: teacher_one_jar,
                body: { ...valid_create_body, title: "A".repeat(151) }
            }
        );

        await expect_status(
            "Create course rejects empty description",
            "POST",
            "/api/courses/create_course",
            400,
            {
                jar: teacher_one_jar,
                body: { ...valid_create_body, description: "  " }
            }
        );

        await expect_status(
            "Create course rejects description longer than 5000 characters",
            "POST",
            "/api/courses/create_course",
            400,
            {
                jar: teacher_one_jar,
                body: { ...valid_create_body, description: "A".repeat(5001) }
            }
        );

        await expect_status(
            "Create course rejects decimal price",
            "POST",
            "/api/courses/create_course",
            400,
            {
                jar: teacher_one_jar,
                body: { ...valid_create_body, price: 300.5 }
            }
        );

        await expect_status(
            "Create course rejects zero price",
            "POST",
            "/api/courses/create_course",
            400,
            {
                jar: teacher_one_jar,
                body: { ...valid_create_body, price: 0 }
            }
        );

        await expect_status(
            "Create course rejects negative price",
            "POST",
            "/api/courses/create_course",
            400,
            {
                jar: teacher_one_jar,
                body: { ...valid_create_body, price: -10 }
            }
        );

        await expect_status(
            "Create course rejects string price",
            "POST",
            "/api/courses/create_course",
            400,
            {
                jar: teacher_one_jar,
                body: { ...valid_create_body, price: "300" }
            }
        );

        await expect_status(
            "Create course rejects object price injection",
            "POST",
            "/api/courses/create_course",
            400,
            {
                jar: teacher_one_jar,
                body: { ...valid_create_body, price: { $gt: 0 } }
            }
        );

        await expect_status(
            "Create course rejects invalid class ObjectId",
            "POST",
            "/api/courses/create_course",
            400,
            {
                jar: teacher_one_jar,
                body: { ...valid_create_body, class_id: "not-an-object-id" }
            }
        );

        await expect_status(
            "Create course rejects invalid subject ObjectId",
            "POST",
            "/api/courses/create_course",
            400,
            {
                jar: teacher_one_jar,
                body: { ...valid_create_body, subject_id: "not-an-object-id" }
            }
        );

        await expect_status(
            "Create course rejects unknown but valid class ID",
            "POST",
            "/api/courses/create_course",
            404,
            {
                jar: teacher_one_jar,
                body: {
                    ...valid_create_body,
                    class_id: new mongoose.Types.ObjectId().toString()
                }
            }
        );

        await expect_status(
            "Create course rejects subject belonging to a different class",
            "POST",
            "/api/courses/create_course",
            404,
            {
                jar: teacher_one_jar,
                body: {
                    ...valid_create_body,
                    subject_id: science_subject_id
                }
            }
        );

        await expect_status(
            "Create course rejects valid but unknown subject ID",
            "POST",
            "/api/courses/create_course",
            404,
            {
                jar: teacher_one_jar,
                body: {
                    ...valid_create_body,
                    subject_id: new mongoose.Types.ObjectId().toString()
                }
            }
        );

        await expect_status(
            "Create course rejects term longer than 50 characters",
            "POST",
            "/api/courses/create_course",
            400,
            {
                jar: teacher_one_jar,
                body: { ...valid_create_body, term: "T".repeat(51) }
            }
        );

        await expect_status(
            "Create course rejects academic year longer than 20 characters",
            "POST",
            "/api/courses/create_course",
            400,
            {
                jar: teacher_one_jar,
                body: { ...valid_create_body, academic_year: "Y".repeat(21) }
            }
        );

        await expect_status(
            "Create course rejects unsupported NoSQL-style field",
            "POST",
            "/api/courses/create_course",
            400,
            {
                jar: teacher_one_jar,
                body: { ...valid_create_body, "$where": "this.price > 0" }
            }
        );

        // --------------------------------------------------
        // 5. CREATE VALID COURSES
        // --------------------------------------------------

        const first_course_result = await run_test(
            "Approved teacher creates a valid course with correct relationships",
            async () => {
                const response = await create_course_as_teacher(
                    teacher_one_jar,
                    class_one_id,
                    arabic_subject_id,
                    `Arabic Course One ${test_users.suffix}`,
                    {
                        term: "First Term",
                        academic_year: "2026-2027"
                    }
                );

                assert.equal(response.status, 201, JSON.stringify(response.body));
                assert_successful_data(response.body);

                const course = response.body.data;

                assert.ok(course._id, "Course ID is missing");
                assert.equal(course.price, 300);
                assert.equal(course.is_active, true);
                assert.equal(course.teacher._id, test_users.teacher_one._id.toString());
                assert.equal(course.class._id, class_one_id);
                assert.equal(course.subject._id, arabic_subject_id);
                assert.equal(course.title, `Arabic Course One ${test_users.suffix}`);

                // Public response must not expose the teacher's email.
                assert.equal(course.teacher.email, undefined);

                return response;
            }
        );

        const first_course_response = must_succeed(
            first_course_result,
            "First course creation failed. Remaining dependent tests cannot run."
        );

        test_courses = {};
        test_courses.first = first_course_response.body.data;

        const second_course_result = await run_test(
            "Teacher can create multiple courses for the same class and subject",
            async () => {
                const response = await create_course_as_teacher(
                    teacher_one_jar,
                    class_one_id,
                    arabic_subject_id,
                    `Arabic Revision Course ${test_users.suffix}`,
                    { price: 250 }
                );

                assert.equal(response.status, 201, JSON.stringify(response.body));
                assert.notEqual(response.body.data._id, test_courses.first._id);

                return response;
            }
        );

        const second_course_response = must_succeed(
            second_course_result,
            "Second course creation failed."
        );

        test_courses.second = second_course_response.body.data;

        const other_teacher_course_result = await run_test(
            "Second approved teacher can create a course",
            async () => {
                const response = await create_course_as_teacher(
                    teacher_two_jar,
                    class_two_id,
                    science_subject_id,
                    `Science Course By Teacher Two ${test_users.suffix}`
                );

                assert.equal(response.status, 201, JSON.stringify(response.body));

                return response;
            }
        );

        const other_teacher_course_response = must_succeed(
            other_teacher_course_result,
            "Second teacher course creation failed."
        );

        test_courses.other_teacher = other_teacher_course_response.body.data;

        const concurrency_course_response = await create_course_as_teacher(
            teacher_one_jar,
            class_one_id,
            mathematics_subject_id,
            `Concurrency Course ${test_users.suffix}`
        );

        assert.equal(
            concurrency_course_response.status,
            201,
            `Could not create concurrency test course: ${JSON.stringify(concurrency_course_response.body)}`
        );

        test_courses.concurrency = concurrency_course_response.body.data;

        console.log("");

        // --------------------------------------------------
        // 6. TEACHER COURSE LIST, DETAILS AND OWNERSHIP
        // --------------------------------------------------

        await expect_status(
            "Teacher can list own courses",
            "GET",
            "/api/courses/get_my_courses?page=1&limit=20",
            200,
            {
                jar: teacher_one_jar,
                verify: (body) => {
                    assert_successful_data(body);
                    assert.ok(Array.isArray(body.data.courses));
                    assert.ok(body.data.courses.length >= 3);

                    assert.ok(
                        body.data.courses.every(
                            (course) => course.teacher._id === test_users.teacher_one._id.toString()
                        )
                    );
                }
            }
        );

        await expect_status(
            "Teacher course list supports pagination",
            "GET",
            "/api/courses/get_my_courses?page=1&limit=1",
            200,
            {
                jar: teacher_one_jar,
                verify: (body) => {
                    assert.equal(body.data.courses.length, 1);
                    assert.equal(body.data.pagination.limit, 1);
                    assert.ok(body.data.pagination.total_courses >= 3);
                }
            }
        );

        await expect_status(
            "Teacher can view own course details",
            "GET",
            `/api/courses/get_my_course/${test_courses.first._id}`,
            200,
            { jar: teacher_one_jar }
        );

        await expect_status(
            "Teacher cannot view another teacher course as own course",
            "GET",
            `/api/courses/get_my_course/${test_courses.other_teacher._id}`,
            403,
            { jar: teacher_one_jar }
        );

        await expect_status(
            "Student cannot access teacher course list",
            "GET",
            "/api/courses/get_my_courses",
            403,
            { jar: student_jar }
        );

        await expect_status(
            "Student cannot access teacher own-course details",
            "GET",
            `/api/courses/get_my_course/${test_courses.first._id}`,
            403,
            { jar: student_jar }
        );

        await expect_status(
            "Teacher pagination rejects limit above 100",
            "GET",
            "/api/courses/get_my_courses?limit=101",
            400,
            { jar: teacher_one_jar }
        );

        await expect_status(
            "Teacher pagination rejects page zero",
            "GET",
            "/api/courses/get_my_courses?page=0",
            400,
            { jar: teacher_one_jar }
        );

        await expect_status(
            "Teacher course list rejects unsupported query parameters",
            "GET",
            "/api/courses/get_my_courses?teacher_id=123",
            400,
            { jar: teacher_one_jar }
        );

        // --------------------------------------------------
        // 7. PUBLIC COURSE DISCOVERY AND FILTERS
        // --------------------------------------------------

        await expect_status(
            "Public can list courses by class and subject",
            "GET",
            `/api/courses/get_all_courses?class_id=${class_one_id}&subject_id=${arabic_subject_id}&page=1&limit=20`,
            200,
            {
                verify: (body) => {
                    assert_successful_data(body);
                    assert.ok(Array.isArray(body.data.courses));

                    assert.ok(
                        body.data.courses.some(
                            (course) => course._id === test_courses.first._id
                        )
                    );
                }
            }
        );

        await expect_status(
            "Public can filter courses by teacher",
            "GET",
            `/api/courses/get_all_courses?class_id=${class_one_id}&subject_id=${arabic_subject_id}&teacher_id=${test_users.teacher_one._id}`,
            200,
            {
                verify: (body) => {
                    assert.ok(
                        body.data.courses.every(
                            (course) => course.teacher._id === test_users.teacher_one._id.toString()
                        )
                    );
                }
            }
        );

        await expect_status(
            "Public can find teachers for a class and subject",
            "GET",
            `/api/courses/get_teachers_by_class_subject?class_id=${class_one_id}&subject_id=${arabic_subject_id}`,
            200,
            {
                verify: (body) => {
                    assert.ok(Array.isArray(body.data));

                    assert.ok(
                        body.data.some(
                            (teacher) => teacher._id === test_users.teacher_one._id.toString()
                        )
                    );
                }
            }
        );

        await expect_status(
            "Public can view active course details",
            "GET",
            `/api/courses/get_course/${test_courses.first._id}`,
            200,
            {
                verify: (body) => {
                    assert.equal(body.data._id, test_courses.first._id);
                    assert.equal(body.data.subject._id, arabic_subject_id);
                }
            }
        );

        await expect_status(
            "Public course filters reject class_id without subject_id",
            "GET",
            `/api/courses/get_all_courses?class_id=${class_one_id}`,
            400
        );

        await expect_status(
            "Public course filters reject subject_id without class_id",
            "GET",
            `/api/courses/get_all_courses?subject_id=${arabic_subject_id}`,
            400
        );

        await expect_status(
            "Public course filters reject invalid teacher ID",
            "GET",
            "/api/courses/get_all_courses?teacher_id=invalid-id",
            400
        );

        await expect_status(
            "Public course filters reject unsupported active status filter",
            "GET",
            "/api/courses/get_all_courses?is_active=false",
            400
        );

        await expect_status(
            "Public course filters reject NoSQL query operator injection",
            "GET",
            `/api/courses/get_all_courses?class_id%5B%24ne%5D=${class_one_id}`,
            400
        );

        await expect_status(
            "Public teacher lookup rejects missing subject ID",
            "GET",
            `/api/courses/get_teachers_by_class_subject?class_id=${class_one_id}`,
            400
        );

        await expect_status(
            "Public teacher lookup rejects subject from another class",
            "GET",
            `/api/courses/get_teachers_by_class_subject?class_id=${class_one_id}&subject_id=${science_subject_id}`,
            404
        );

        await expect_status(
            "Public course list validates page number",
            "GET",
            `/api/courses/get_all_courses?class_id=${class_one_id}&subject_id=${arabic_subject_id}&page=0`,
            400
        );

        await expect_status(
            "Public course list validates page size",
            "GET",
            `/api/courses/get_all_courses?class_id=${class_one_id}&subject_id=${arabic_subject_id}&limit=101`,
            400
        );

        // --------------------------------------------------
        // 8. COURSE UPDATE VALIDATION AND OWNERSHIP
        // --------------------------------------------------

        await expect_status(
            "Teacher can update own course title and description",
            "PATCH",
            `/api/courses/update_course/${test_courses.first._id}`,
            200,
            {
                jar: teacher_one_jar,
                body: {
                    title: `Updated Arabic Course ${test_users.suffix}`,
                    description: "Updated course description"
                },
                verify: (body) => {
                    assert.equal(body.data.title, `Updated Arabic Course ${test_users.suffix}`);
                    assert.equal(body.data.description, "Updated course description");
                }
            }
        );

        await expect_status(
            "Teacher can update course price using whole EGP",
            "PATCH",
            `/api/courses/update_course/${test_courses.first._id}`,
            200,
            {
                jar: teacher_one_jar,
                body: { price: 450 },
                verify: (body) => assert.equal(body.data.price, 450)
            }
        );

        await expect_status(
            "Course update rejects decimal price",
            "PATCH",
            `/api/courses/update_course/${test_courses.first._id}`,
            400,
            {
                jar: teacher_one_jar,
                body: { price: 450.75 }
            }
        );

        await expect_status(
            "Course update rejects zero price",
            "PATCH",
            `/api/courses/update_course/${test_courses.first._id}`,
            400,
            {
                jar: teacher_one_jar,
                body: { price: 0 }
            }
        );

        await expect_status(
            "Course update rejects negative price",
            "PATCH",
            `/api/courses/update_course/${test_courses.first._id}`,
            400,
            {
                jar: teacher_one_jar,
                body: { price: -1 }
            }
        );

        await expect_status(
            "Course update rejects empty body",
            "PATCH",
            `/api/courses/update_course/${test_courses.first._id}`,
            400,
            {
                jar: teacher_one_jar,
                body: {}
            }
        );

        await expect_status(
            "Course update requires class_id and subject_id together",
            "PATCH",
            `/api/courses/update_course/${test_courses.first._id}`,
            400,
            {
                jar: teacher_one_jar,
                body: { class_id: class_two_id }
            }
        );

        await expect_status(
            "Course update rejects subject_id without class_id",
            "PATCH",
            `/api/courses/update_course/${test_courses.first._id}`,
            400,
            {
                jar: teacher_one_jar,
                body: { subject_id: science_subject_id }
            }
        );

        await expect_status(
            "Course update rejects teacher ownership field injection",
            "PATCH",
            `/api/courses/update_course/${test_courses.first._id}`,
            400,
            {
                jar: teacher_one_jar,
                body: { teacher: test_users.admin._id.toString() }
            }
        );

        await expect_status(
            "Course update rejects teacher_id injection",
            "PATCH",
            `/api/courses/update_course/${test_courses.first._id}`,
            400,
            {
                jar: teacher_one_jar,
                body: { teacher_id: test_users.admin._id.toString() }
            }
        );

        await expect_status(
            "Course update rejects is_active mass assignment",
            "PATCH",
            `/api/courses/update_course/${test_courses.first._id}`,
            400,
            {
                jar: teacher_one_jar,
                body: { is_active: false }
            }
        );

        await expect_status(
            "Teacher cannot update another teacher's course",
            "PATCH",
            `/api/courses/update_course/${test_courses.other_teacher._id}`,
            403,
            {
                jar: teacher_one_jar,
                body: { price: 999 }
            }
        );

        await expect_status(
            "Student cannot update a course",
            "PATCH",
            `/api/courses/update_course/${test_courses.first._id}`,
            403,
            {
                jar: student_jar,
                body: { price: 999 }
            }
        );

        await expect_status(
            "Teacher cannot move course to subject belonging to another class",
            "PATCH",
            `/api/courses/update_course/${test_courses.first._id}`,
            404,
            {
                jar: teacher_one_jar,
                body: {
                    class_id: class_one_id,
                    subject_id: science_subject_id
                }
            }
        );

        await expect_status(
            "Teacher can move own course to another valid class and subject",
            "PATCH",
            `/api/courses/update_course/${test_courses.second._id}`,
            200,
            {
                jar: teacher_one_jar,
                body: {
                    class_id: class_two_id,
                    subject_id: science_subject_id
                },
                verify: (body) => {
                    assert.equal(body.data.class._id, class_two_id);
                    assert.equal(body.data.subject._id, science_subject_id);
                    assert.equal(body.data.teacher._id, test_users.teacher_one._id.toString());
                }
            }
        );

        await expect_status(
            "Course update rejects invalid course ID",
            "PATCH",
            "/api/courses/update_course/not-an-id",
            400,
            {
                jar: teacher_one_jar,
                body: { price: 500 }
            }
        );

        await expect_status(
            "Course update returns 404 for unknown course ID",
            "PATCH",
            `/api/courses/update_course/${new mongoose.Types.ObjectId()}`,
            404,
            {
                jar: teacher_one_jar,
                body: { price: 500 }
            }
        );

        await expect_status(
            "Teacher can clear optional term and academic year",
            "PATCH",
            `/api/courses/update_course/${test_courses.first._id}`,
            200,
            {
                jar: teacher_one_jar,
                body: {
                    term: null,
                    academic_year: null
                },
                verify: (body) => {
                    assert.equal(body.data.term, null);
                    assert.equal(body.data.academic_year, null);
                }
            }
        );

        // --------------------------------------------------
        // 9. ADMIN COURSE MANAGEMENT
        // --------------------------------------------------

        await expect_status(
            "Admin can list all courses with pagination",
            "GET",
            "/api/courses/admin/get_all_courses?page=1&limit=100",
            200,
            {
                jar: admin_jar,
                verify: (body) => {
                    assert_successful_data(body);
                    assert.ok(Array.isArray(body.data.courses));
                    assert.ok(body.data.pagination.total_courses >= 3);
                }
            }
        );

        await expect_status(
            "Admin can filter courses by teacher",
            "GET",
            `/api/courses/admin/get_all_courses?teacher_id=${test_users.teacher_one._id}`,
            200,
            {
                jar: admin_jar,
                verify: (body) => {
                    assert.ok(
                        body.data.courses.every(
                            (course) => course.teacher._id === test_users.teacher_one._id.toString()
                        )
                    );
                }
            }
        );

        await expect_status(
            "Admin can filter courses by class and subject",
            "GET",
            `/api/courses/admin/get_all_courses?class_id=${class_one_id}&subject_id=${arabic_subject_id}`,
            200,
            {
                jar: admin_jar,
                verify: (body) => {
                    assert.ok(
                        body.data.courses.every(
                            (course) =>
                                course.class._id === class_one_id &&
                                course.subject_id === arabic_subject_id
                        )
                    );
                }
            }
        );

        await expect_status(
            "Admin can view any course details",
            "GET",
            `/api/courses/admin/get_course/${test_courses.first._id}`,
            200,
            { jar: admin_jar }
        );

        await expect_status(
            "Admin can update any teacher course price",
            "PATCH",
            `/api/courses/update_course/${test_courses.first._id}`,
            200,
            {
                jar: admin_jar,
                body: { price: 500 },
                verify: (body) => assert.equal(body.data.price, 500)
            }
        );

        await expect_status(
            "Admin cannot modify course owner through update endpoint",
            "PATCH",
            `/api/courses/update_course/${test_courses.first._id}`,
            400,
            {
                jar: admin_jar,
                body: { teacher: test_users.admin._id.toString() }
            }
        );

        await expect_status(
            "Admin course list rejects invalid is_active value",
            "GET",
            "/api/courses/admin/get_all_courses?is_active=yes",
            400,
            { jar: admin_jar }
        );

        await expect_status(
            "Admin course list rejects unsupported query fields",
            "GET",
            "/api/courses/admin/get_all_courses?password=test",
            400,
            { jar: admin_jar }
        );

        // --------------------------------------------------
        // 10. COURSE DEACTIVATION AND ACTIVATION
        // --------------------------------------------------

        await expect_status(
            "Teacher cannot use admin course deactivation endpoint",
            "PATCH",
            `/api/courses/admin/deactivate_course/${test_courses.other_teacher._id}`,
            403,
            { jar: teacher_one_jar }
        );

        await expect_status(
            "Admin can deactivate a course",
            "PATCH",
            `/api/courses/admin/deactivate_course/${test_courses.other_teacher._id}`,
            200,
            {
                jar: admin_jar,
                verify: (body) => assert.equal(body.data.is_active, false)
            }
        );

        await expect_status(
            "Public cannot view a deactivated course",
            "GET",
            `/api/courses/get_course/${test_courses.other_teacher._id}`,
            404
        );

        await expect_status(
            "Public course listing hides deactivated course",
            "GET",
            `/api/courses/get_all_courses?class_id=${class_two_id}&subject_id=${science_subject_id}`,
            200,
            {
                verify: (body) => {
                    assert.equal(
                        body.data.courses.some(
                            (course) => course._id === test_courses.other_teacher._id
                        ),
                        false
                    );
                }
            }
        );

        await expect_status(
            "Admin can still see deactivated course",
            "GET",
            "/api/courses/admin/get_all_courses?is_active=false",
            200,
            {
                jar: admin_jar,
                verify: (body) => {
                    assert.ok(
                        body.data.courses.some(
                            (course) => course._id === test_courses.other_teacher._id
                        )
                    );
                }
            }
        );

        await expect_status(
            "Cannot deactivate an already inactive course",
            "PATCH",
            `/api/courses/admin/deactivate_course/${test_courses.other_teacher._id}`,
            409,
            { jar: admin_jar }
        );

        const old_teacher_two_access = teacher_two_jar.get(access_cookie_name)?.value;
        const old_teacher_two_refresh = teacher_two_jar.get(refresh_cookie_name)?.value;

        assert.ok(old_teacher_two_access, "Second teacher access token is missing");
        assert.ok(old_teacher_two_refresh, "Second teacher refresh token is missing");

        const old_teacher_two_jar = create_cookie_jar();

        old_teacher_two_jar.set(access_cookie_name, {
            value: old_teacher_two_access,
            path: cookie_paths[access_cookie_name]
        });

        old_teacher_two_jar.set(refresh_cookie_name, {
            value: old_teacher_two_refresh,
            path: cookie_paths[refresh_cookie_name]
        });

        await expect_status(
            "Admin suspends the owner of an inactive course",
            "PATCH",
            `/api/users/suspend_user/${test_users.teacher_two._id}`,
            200,
            { jar: admin_jar }
        );

        await expect_status(
            "Inactive course cannot be reactivated while its teacher is suspended",
            "PATCH",
            `/api/courses/admin/activate_course/${test_courses.other_teacher._id}`,
            409,
            { jar: admin_jar }
        );

        await expect_status(
            "Admin reactivates the second teacher",
            "PATCH",
            `/api/users/activate_user/${test_users.teacher_two._id}`,
            200,
            { jar: admin_jar }
        );

        await expect_status(
            "Old second-teacher access token is invalid after reactivation",
            "GET",
            "/api/users/me",
            401,
            { jar: old_teacher_two_jar }
        );

        teacher_two_jar.clear();

        await login_user(
            test_users.teacher_two,
            teacher_two_jar,
            "Reactivated teacher two"
        );

        await expect_status(
            "Admin can reactivate the other teacher course after teacher reactivation",
            "PATCH",
            `/api/courses/admin/activate_course/${test_courses.other_teacher._id}`,
            200,
            { jar: admin_jar }
        );

        // --------------------------------------------------
        // 11. CONCURRENT STATUS CHANGE TESTS
        // --------------------------------------------------

        await run_test(
            "Concurrent deactivation requests allow only one successful update",
            async () => {
                const results = await Promise.all([
                    send_request(
                        "PATCH",
                        `/api/courses/admin/deactivate_course/${test_courses.concurrency._id}`,
                        { jar: admin_jar }
                    ),
                    send_request(
                        "PATCH",
                        `/api/courses/admin/deactivate_course/${test_courses.concurrency._id}`,
                        { jar: admin_jar }
                    )
                ]);

                const statuses = results.map((item) => item.status).sort();

                assert.deepEqual(statuses, [200, 409]);
            }
        );

        await run_test(
            "Concurrent activation requests allow only one successful update",
            async () => {
                const results = await Promise.all([
                    send_request(
                        "PATCH",
                        `/api/courses/admin/activate_course/${test_courses.concurrency._id}`,
                        { jar: admin_jar }
                    ),
                    send_request(
                        "PATCH",
                        `/api/courses/admin/activate_course/${test_courses.concurrency._id}`,
                        { jar: admin_jar }
                    )
                ]);

                const statuses = results.map((item) => item.status).sort();

                assert.deepEqual(statuses, [200, 409]);
            }
        );

        // --------------------------------------------------
        // 12. CLASS AND SUBJECT DEPENDENCY CHECKS
        // --------------------------------------------------

        await expect_status(
            "Admin deactivates subject currently used by course",
            "PATCH",
            `/api/classes/deactivate_subject/${class_one_id}/${arabic_subject_id}`,
            200,
            { jar: admin_jar }
        );

        await expect_status(
            "New course cannot use an inactive subject",
            "POST",
            "/api/courses/create_course",
            404,
            {
                jar: teacher_one_jar,
                body: build_valid_course_body(
                    class_one_id,
                    arabic_subject_id,
                    "Inactive Subject"
                )
            }
        );

        await expect_status(
            "Existing course with inactive subject is hidden from public details",
            "GET",
            `/api/courses/get_course/${test_courses.first._id}`,
            404
        );

        await expect_status(
            "Public course listing rejects an inactive subject filter",
            "GET",
            `/api/courses/get_all_courses?class_id=${class_one_id}&subject_id=${arabic_subject_id}`,
            404,
            {
                verify: (body) => {
                    assert.equal(body.success, false);

                    assert.equal(
                        body.message,
                        "Class or active subject not found"
                    );
                }
            }
        );

        await expect_status(
            "Admin can reactivate the subject",
            "PATCH",
            `/api/classes/activate_subject/${class_one_id}/${arabic_subject_id}`,
            200,
            { jar: admin_jar }
        );

        await expect_status(
            "Public can view course again after subject reactivation",
            "GET",
            `/api/courses/get_course/${test_courses.first._id}`,
            200
        );

        await expect_status(
            "Admin deactivates class currently used by course",
            "PATCH",
            `/api/classes/deactivate_class/${class_one_id}`,
            200,
            { jar: admin_jar }
        );

        await expect_status(
            "New course cannot use an inactive class",
            "POST",
            "/api/courses/create_course",
            404,
            {
                jar: teacher_one_jar,
                body: build_valid_course_body(
                    class_one_id,
                    arabic_subject_id,
                    "Inactive Class"
                )
            }
        );

        await expect_status(
            "Existing course linked to inactive class is hidden publicly",
            "GET",
            `/api/courses/get_course/${test_courses.first._id}`,
            404
        );

        await expect_status(
            "Admin can deactivate course while its class is inactive",
            "PATCH",
            `/api/courses/admin/deactivate_course/${test_courses.first._id}`,
            200,
            { jar: admin_jar }
        );

        await expect_status(
            "Course cannot be activated while its class is inactive",
            "PATCH",
            `/api/courses/admin/activate_course/${test_courses.first._id}`,
            404,
            { jar: admin_jar }
        );

        await expect_status(
            "Admin can reactivate the class",
            "PATCH",
            `/api/classes/activate_class/${class_one_id}`,
            200,
            { jar: admin_jar }
        );

        await expect_status(
            "Admin can reactivate the deactivated course after dependencies return",
            "PATCH",
            `/api/courses/admin/activate_course/${test_courses.first._id}`,
            200,
            {
                jar: admin_jar,
                verify: (body) => assert.equal(body.data.is_active, true)
            }
        );

        // --------------------------------------------------
        // 13. TEACHER STATUS AND PUBLIC VISIBILITY
        // --------------------------------------------------

        const old_teacher_access = teacher_one_jar.get(access_cookie_name)?.value;
        const old_teacher_refresh = teacher_one_jar.get(refresh_cookie_name)?.value;

        assert.ok(old_teacher_access, "Teacher access token is missing");
        assert.ok(old_teacher_refresh, "Teacher refresh token is missing");

        const old_teacher_jar = create_cookie_jar();

        old_teacher_jar.set(access_cookie_name, {
            value: old_teacher_access,
            path: cookie_paths[access_cookie_name]
        });

        old_teacher_jar.set(refresh_cookie_name, {
            value: old_teacher_refresh,
            path: cookie_paths[refresh_cookie_name]
        });

        await expect_status(
            "Admin can suspend course teacher",
            "PATCH",
            `/api/users/suspend_user/${test_users.teacher_one._id}`,
            200,
            { jar: admin_jar }
        );

        await expect_status(
            "Suspended teacher cannot access protected course-management API",
            "GET",
            "/api/courses/get_my_courses",
            403,
            { jar: old_teacher_jar }
        );

        await expect_status(
            "Course owned by suspended teacher is hidden from public details",
            "GET",
            `/api/courses/get_course/${test_courses.first._id}`,
            404
        );

        await expect_status(
            "Course owned by suspended teacher is hidden from public listings",
            "GET",
            `/api/courses/get_all_courses?class_id=${class_one_id}&subject_id=${arabic_subject_id}`,
            200,
            {
                verify: (body) => {
                    assert.equal(
                        body.data.courses.some(
                            (course) => course.teacher._id === test_users.teacher_one._id.toString()
                        ),
                        false
                    );
                }
            }
        );

        await expect_status(
            "Suspended teacher is excluded from class-subject teacher list",
            "GET",
            `/api/courses/get_teachers_by_class_subject?class_id=${class_one_id}&subject_id=${arabic_subject_id}`,
            200,
            {
                verify: (body) => {
                    assert.equal(
                        body.data.some(
                            (teacher) => teacher._id === test_users.teacher_one._id.toString()
                        ),
                        false
                    );
                }
            }
        );

        await expect_status(
            "Admin can reactivate course teacher",
            "PATCH",
            `/api/users/activate_user/${test_users.teacher_one._id}`,
            200,
            { jar: admin_jar }
        );

        await expect_status(
            "Old teacher access token stays invalid after reactivation",
            "GET",
            "/api/users/me",
            401,
            { jar: old_teacher_jar }
        );

        await expect_status(
            "Old teacher refresh token stays invalid after reactivation",
            "POST",
            "/api/users/refresh",
            401,
            { jar: old_teacher_jar }
        );

        teacher_one_jar.clear();

        await login_user(
            test_users.teacher_one,
            teacher_one_jar,
            "Reactivated teacher one"
        );

        await expect_status(
            "Reactivated teacher can access own course list after new login",
            "GET",
            "/api/courses/get_my_courses",
            200,
            { jar: teacher_one_jar }
        );

        await expect_status(
            "Course becomes publicly visible again after teacher reactivation",
            "GET",
            `/api/courses/get_course/${test_courses.first._id}`,
            200
        );

        // --------------------------------------------------
        // 14. INVALID IDS AND NOT FOUND CASES
        // --------------------------------------------------

        await expect_status(
            "Public course details reject invalid ID format",
            "GET",
            "/api/courses/get_course/not-an-object-id",
            400
        );

        await expect_status(
            "Public course details return 404 for unknown ID",
            "GET",
            `/api/courses/get_course/${new mongoose.Types.ObjectId()}`,
            404
        );

        await expect_status(
            "Admin course details reject invalid ID format",
            "GET",
            "/api/courses/admin/get_course/not-an-object-id",
            400,
            { jar: admin_jar }
        );

        await expect_status(
            "Admin course details return 404 for unknown ID",
            "GET",
            `/api/courses/admin/get_course/${new mongoose.Types.ObjectId()}`,
            404,
            { jar: admin_jar }
        );

        await expect_status(
            "Admin cannot activate unknown course",
            "PATCH",
            `/api/courses/admin/activate_course/${new mongoose.Types.ObjectId()}`,
            404,
            { jar: admin_jar }
        );

        await expect_status(
            "Admin cannot deactivate unknown course",
            "PATCH",
            `/api/courses/admin/deactivate_course/${new mongoose.Types.ObjectId()}`,
            404,
            { jar: admin_jar }
        );

        console.log("\nAll planned Course API scenarios have been executed.");

    } catch (error) {
        failed += 1;

        console.error(
            `\n\x1b[31mTEST RUNNER ERROR\x1b[0m ${error.stack || error.message}`
        );

    } finally {
        console.log("\nCleaning up temporary test data...");

        if (mongoose.connection.readyState === 1) {
            try {
                if (created_course_ids.length > 0 && Course) {
                    await Course.deleteMany({
                        _id: { $in: created_course_ids }
                    });
                }

                if (created_class_ids.length > 0) {
                    await Class.deleteMany({
                        _id: { $in: created_class_ids }
                    });
                }

                if (created_user_ids.length > 0) {
                    await User.deleteMany({
                        _id: { $in: created_user_ids }
                    });
                }

                console.log("Temporary test courses, classes, and users removed.");
            } catch (error) {
                failed += 1;
                console.error(`Cleanup failed: ${error.message}`);
            }
        }

        if (server) {
            server.closeAllConnections?.();

            await new Promise((resolve) => {
                server.close(resolve);
            });
        }

        if (mongoose.connection.readyState !== 0) {
            await mongoose.disconnect();
        }

        console.log("\n================================================");
        console.log("          COURSES API TEST RESULTS");
        console.log("================================================");
        console.log(`Passed:  ${passed}`);
        console.log(`Failed:  ${failed}`);
        console.log(`Skipped: ${skipped}`);
        console.log(`Total:   ${passed + failed + skipped}`);
        console.log("================================================");

        if (failed === 0) {
            console.log("\x1b[32mALL EXECUTED TESTS PASSED\x1b[0m");
        } else {
            console.log("\x1b[31mSOME TESTS FAILED\x1b[0m");
            process.exitCode = 1;
        }
    }
}

main();

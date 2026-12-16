
require("dotenv").config();
const jwt = require("jsonwebtoken");

const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const bcrypt = require("bcrypt");
const mongoose = require("mongoose");
const readline = require("node:readline/promises");
const { stdin, stdout } = require("node:process");

const access_cookie_name = "eduai_token";
const refresh_cookie_name = "eduai_refresh_token";

const cookie_paths = {
    [access_cookie_name]: "/api",
    [refresh_cookie_name]: "/api/users/refresh"
};

const created_user_ids = [];
const created_class_ids = [];
const created_course_ids = [];
const created_payment_ids = [];

let User;
let Class;
let Course;
let Lesson;
let Payment;
let Subscription;

let app_server;
let base_url;
let suffix;
let test_password;

let passed = 0;
let failed = 0;
let skipped = 0;

// --------------------------------------------------
// GENERAL HELPERS
// --------------------------------------------------

function delay(milliseconds) {
    return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

function create_cookie_jar() {
    return new Map();
}

// --------------------------------------------------
// COOKIE HANDLING
// --------------------------------------------------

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
// HTTP REQUEST
// --------------------------------------------------

async function request(method, request_path, options = {}) {
    const jar = options.jar || create_cookie_jar();
    const headers = { ...(options.headers || {}) };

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
// TEST RUNNER
// --------------------------------------------------

async function run_test(name, callback) {
    try {
        const result = await callback();

        passed += 1;

        console.log(`\x1b[32mPASS\x1b[0m ${name}`);

        return {
            ok: true,
            result
        };
    } catch (error) {
        failed += 1;

        console.log(`\x1b[31mFAIL\x1b[0m ${name}`);
        console.log(`     ${error.message}`);

        return {
            ok: false,
            error
        };
    }
}

async function must_request(
    name,
    method,
    path,
    expected_status,
    options = {}
) {
    const response = await request(method, path, options);

    assert.equal(
        response.status,
        expected_status,
        `${name}: expected HTTP ${expected_status}, received ${response.status}. Response: ${JSON.stringify(response.body)}`
    );

    return response;
}

function assert_success(body) {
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

// --------------------------------------------------
// AUTHENTICATION
// --------------------------------------------------

async function register_user(role, name, email, jar) {
    const route = role === "teacher"
        ? "/api/users/register_teacher"
        : "/api/users/register_student";

    const response = await must_request(
        `${role} registration`,
        "POST",
        route,
        201,
        {
            jar,
            body: {
                name,
                email,
                password: test_password
            }
        }
    );

    assert_success(response.body);
    assert.equal(response.body.data.role, role);

    created_user_ids.push(response.body.data._id);

    return response.body.data;
}

async function login_user(email, jar) {
    const response = await must_request(
        "User login",
        "POST",
        "/api/users/login",
        200,
        {
            jar,
            body: {
                email,
                password: test_password
            }
        }
    );

    assert_success(response.body);

    assert.ok(
        jar.has(access_cookie_name),
        "Access cookie was not set"
    );

    assert.ok(
        jar.has(refresh_cookie_name),
        "Refresh cookie was not set"
    );

    return response.body.data;
}



async function authenticate_seeded_admin(admin, jar) {
    const admin_id = admin._id.toString();

    const stored_admin = await User.findById(admin_id)
        .select("+token_version");

    assert.ok(
        stored_admin,
        "Temporary Admin was not found"
    );

    const {
        get_user_by_id_service
    } = require("../src/services/user.service");

    const service_user = await get_user_by_id_service(admin_id);

    assert.ok(
        service_user,
        "User service cannot find the seeded Admin"
    );

    const access_token = jwt.sign(
        {
            user_id: service_user._id.toString(),
            token_version: service_user.token_version
        },
        process.env.JWT_SECRET,
        {
            expiresIn: "15m",
            algorithm: "HS256"
        }
    );

    const decoded_token = jwt.verify(
        access_token,
        process.env.JWT_SECRET,
        {
            algorithms: ["HS256"]
        }
    );

    const cookie_path = "/api";

    jar.clear();

    jar.set(access_cookie_name, {
        value: access_token,
        path: cookie_path
    });

    // Debug without exposing the JWT itself.
    const outgoing_cookie = create_cookie_header(
        jar,
        "/api/users/me"
    );

    console.log("\n[ADMIN JWT DIAGNOSTICS]", {
        expected_admin_id: admin_id,
        token_user_id: decoded_token.user_id,
        ids_match: decoded_token.user_id === admin_id,
        token_version: decoded_token.token_version,
        cookie_name: access_cookie_name,
        cookie_is_attached: outgoing_cookie.includes(
            `${access_cookie_name}=`
        ),
        user_database: User.db.name,
        collection: User.collection.collectionName
    });

    assert.equal(
        decoded_token.user_id,
        admin_id,
        "JWT user ID does not match seeded Admin ID"
    );

    assert.ok(
        outgoing_cookie.includes(`${access_cookie_name}=`),
        "Access cookie is not attached to /api/users/me"
    );

    const response = await must_request(
        "Admin authentication preflight",
        "GET",
        "/api/users/me",
        200,
        { jar }
    );

    assert_success(response.body);

    assert.equal(
        response.body.data._id,
        admin_id
    );

    return response.body.data;
}



// --------------------------------------------------
// TEMPORARY ADMIN
// --------------------------------------------------

async function create_admin() {
    const password_hash = await bcrypt.hash(
        test_password,
        12
    );

    const admin = await User.create({
        name: `Payment E2E Admin ${suffix}`,
        email: `payment-e2e-admin-${suffix}@example.test`,
        password_hash,
        role: "admin",
        account_status: "active",
        approval_status: "not_required",
        token_version: 0
    });

    created_user_ids.push(admin._id.toString());

    return admin;
}

// --------------------------------------------------
// CLASS AND SUBJECT
// --------------------------------------------------

async function create_class_and_subject(admin_jar) {
    const class_response = await must_request(
        "Admin creates Class",
        "POST",
        "/api/classes/create_class",
        201,
        {
            jar: admin_jar,
            body: {
                name: `Payment E2E Class ${suffix}`,
                education_stage: "preparatory",
                subjects: []
            }
        }
    );

    assert_success(class_response.body);

    const class_data = class_response.body.data;

    created_class_ids.push(class_data._id);

    const subject_response = await must_request(
        "Admin adds Subject",
        "POST",
        `/api/classes/add_subject/${class_data._id}`,
        201,
        {
            jar: admin_jar,
            body: {
                name: `Mathematics ${suffix}`
            }
        }
    );

    assert_success(subject_response.body);

    const subject = subject_response.body.data.subjects.find(
        (item) => item.name === `Mathematics ${suffix}`
    );

    assert.ok(subject, "New subject was not returned by API");

    return {
        class_data,
        subject
    };
}

// --------------------------------------------------
// COURSE
// --------------------------------------------------

async function create_course(
    teacher_jar,
    class_id,
    subject_id,
    title,
    price
) {
    const response = await must_request(
        `Teacher creates ${title}`,
        "POST",
        "/api/courses/create_course",
        201,
        {
            jar: teacher_jar,
            body: {
                title,
                description: `Full payment journey test course ${suffix}`,
                class_id,
                subject_id,
                price,
                term: "First Term",
                academic_year: "2026-2027"
            }
        }
    );

    assert_success(response.body);

    created_course_ids.push(response.body.data._id);

    return response.body.data;
}

// --------------------------------------------------
// LESSONS
// --------------------------------------------------

async function create_course_lessons(
    teacher_jar,
    course_id,
    prefix
) {
    const free_response = await must_request(
        `${prefix}: create free lesson`,
        "POST",
        "/api/lessons/create_lesson",
        201,
        {
            jar: teacher_jar,
            body: {
                course_id,
                title: `${prefix} Free Preview`,
                description: "Free preview lesson",
                order: 1,
                video_provider: "test_provider",
                video_asset_id: `free-${suffix}-${prefix}`
            }
        }
    );

    assert_success(free_response.body);

    const paid_response = await must_request(
        `${prefix}: create paid lesson`,
        "POST",
        "/api/lessons/create_lesson",
        201,
        {
            jar: teacher_jar,
            body: {
                course_id,
                title: `${prefix} Paid Lesson`,
                description: "Paid lesson",
                order: 2,
                video_provider: "test_provider",
                video_asset_id: `paid-${suffix}-${prefix}`
            }
        }
    );

    assert_success(paid_response.body);

    return {
        free_lesson: free_response.body.data,
        paid_lesson: paid_response.body.data
    };
}

// --------------------------------------------------
// WEBHOOK SIGNATURE TEST HELPERS
// --------------------------------------------------

function create_signed_webhook(data) {
    const payment_api_key = process.env.KASHIER_PAYMENT_API_KEY;

    assert.ok(
        payment_api_key,
        "KASHIER_PAYMENT_API_KEY is missing"
    );

    const payload = [...data.signatureKeys]
        .sort()
        .map(
            (key) => `${key}=${encodeURIComponent(String(data[key]))}`
        )
        .join("&");

    return crypto
        .createHmac("sha256", payment_api_key)
        .update(payload)
        .digest("hex");
}

function create_webhook_payload(payment, overrides = {}) {
    const data = {
        amount: payment.amount,
        currency: payment.currency,
        merchantOrderId: payment.merchant_order_id,
        status: "SUCCESS",
        transactionId: payment.provider_transaction_id ||
            "TX-TEST-NOT-REAL",
        transactionResponseCode: "00",
        signatureKeys: [
            "amount",
            "currency",
            "merchantOrderId",
            "status",
            "transactionId",
            "transactionResponseCode"
        ]
    };

    Object.assign(data, overrides);

    return {
        event: "pay",
        data
    };
}

// --------------------------------------------------
// PAYMENT STATUS
// --------------------------------------------------

async function get_payment(student_jar, payment_id) {
    const response = await must_request(
        "Student reads own Payment",
        "GET",
        `/api/payments/get_my_payment/${payment_id}`,
        200,
        {
            jar: student_jar
        }
    );

    assert_success(response.body);

    return response.body.data;
}

async function wait_for_payment_status(
    student_jar,
    payment_id,
    target_statuses,
    timeout_ms = 120000
) {
    const started_at = Date.now();

    let last_status = "unknown";

    while (Date.now() - started_at < timeout_ms) {
        const response = await request(
            "GET",
            `/api/payments/get_my_payment/${payment_id}`,
            {
                jar: student_jar
            }
        );

        if (
            response.status === 200 &&
            response.body?.data
        ) {
            last_status = response.body.data.status;

            if (target_statuses.includes(last_status)) {
                return response.body.data;
            }
        }

        await delay(2000);
    }

    throw new Error(
        `Payment did not reach [${target_statuses.join(", ")}] within ${timeout_ms / 1000}s. Last status: ${last_status}. Check ngrok requests and Kashier webhook delivery.`
    );
}

// --------------------------------------------------
// MANUAL CHECKOUT
// --------------------------------------------------

async function prompt_to_finish_checkouts(
    checkout_items,
    payment_card_note
) {
    console.log("\n========================================================");
    console.log("MANUAL KASHIER TEST CHECKOUT REQUIRED");
    console.log("========================================================");

    for (const item of checkout_items) {
        console.log(`\n${item.label}`);
        console.log(`Payment ID: ${item.payment_id}`);
        console.log(`Checkout URL: ${item.checkout_url}`);
    }

    console.log(`\n${payment_card_note}`);
    console.log("Open the checkout links in separate browser tabs.");
    console.log("Complete the payments, then return to this Terminal.");

    const rl = readline.createInterface({
        input: stdin,
        output: stdout
    });

    await rl.question(
        "Press ENTER after you finish the checkout(s)... "
    );

    rl.close();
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

    const payment_ids = created_payment_ids.map(
        (id) => new mongoose.Types.ObjectId(id)
    );

    if (user_ids.length) {
        await Subscription.deleteMany({
            student: { $in: user_ids }
        });

        await Payment.deleteMany({
            _id: { $in: payment_ids }
        });
    }

    if (course_ids.length) {
        await Lesson.deleteMany({
            course: { $in: course_ids }
        });

        await Subscription.deleteMany({
            course: { $in: course_ids }
        });

        await Payment.deleteMany({
            course: { $in: course_ids }
        });

        await Course.deleteMany({
            _id: { $in: course_ids }
        });
    }

    if (class_ids.length) {
        await Class.deleteMany({
            _id: { $in: class_ids }
        });
    }

    if (user_ids.length) {
        await User.deleteMany({
            _id: { $in: user_ids }
        });
    }
}

// --------------------------------------------------
// SAFETY CHECKS
// --------------------------------------------------

function validate_test_environment() {
    if (process.env.RUN_EDUAI_PAYMENT_E2E !== "true") {
        throw new Error(
            "Set RUN_EDUAI_PAYMENT_E2E=true before running this script"
        );
    }

    if (process.env.NODE_ENV === "production") {
        throw new Error(
            "Refusing to run payment tests when NODE_ENV=production"
        );
    }

    if (process.env.KASHIER_MODE !== "test") {
        throw new Error(
            "KASHIER_MODE must be exactly test. Live payments are forbidden in this test script"
        );
    }

    const test_mongo_url = process.env.EDUAI_TEST_MONGO_URL;

    if (!test_mongo_url) {
        throw new Error("EDUAI_TEST_MONGO_URL is required");
    }

    const test_database_name = new URL(test_mongo_url)
        .pathname
        .replace(/^\//, "")
        .split("/")[0];

    if (!test_database_name.toLowerCase().includes("test")) {
        throw new Error(
            `Test database name must contain 'test'. Received: ${test_database_name}`
        );
    }

    if (process.env.MONGO_URL) {
        const main_database_name = new URL(process.env.MONGO_URL)
            .pathname
            .replace(/^\//, "")
            .split("/")[0];

        if (main_database_name === test_database_name) {
            throw new Error(
                "EDUAI_TEST_MONGO_URL points to the main database. Use a separate database"
            );
        }
    }

    const required_environment_variables = [
        "JWT_SECRET",
        "KASHIER_PAYMENT_API_KEY",
        "KASHIER_SECRET_KEY",
        "KASHIER_MID",
        "KASHIER_MERCHANT_REDIRECT_URL",
        "KASHIER_WEBHOOK_URL"
    ];

    for (const key of required_environment_variables) {
        if (!process.env[key]) {
            throw new Error(`${key} is missing from .env`);
        }
    }

    const webhook_url = new URL(process.env.KASHIER_WEBHOOK_URL);

    if (
        webhook_url.protocol !== "https:" ||
        ["localhost", "127.0.0.1", "::1"].includes(webhook_url.hostname)
    ) {
        throw new Error(
            "KASHIER_WEBHOOK_URL must be a public HTTPS URL, such as your ngrok URL"
        );
    }
}

// --------------------------------------------------
// MAIN
// --------------------------------------------------

async function main() {
    try {
        validate_test_environment();

        suffix = `${Date.now()}-${crypto.randomBytes(4).toString("hex")}`;

        test_password = `EduAI-Payment-${crypto.randomBytes(12).toString("hex")}A9!`;

        await mongoose.connect(
            process.env.EDUAI_TEST_MONGO_URL,
            {
                serverSelectionTimeoutMS: 15000
            }
        );

        if (!mongoose.connection.name.toLowerCase().includes("test")) {
            throw new Error(
                "Connected database name does not look like a test database"
            );
        }

        User = require("../src/models/user");
        Class = require("../src/models/class");
        Course = require("../src/models/course");
        Lesson = require("../src/models/lesson");
        Payment = require("../src/models/payment");
        Subscription = require("../src/models/subscription");

        await Promise.all([
            User.init(),
            Class.init(),
            Course.init(),
            Lesson.init(),
            Payment.init(),
            Subscription.init()
        ]);

        const app = require("../src/app");

        const port = Number(process.env.PORT) || 5000;

        app_server = await new Promise((resolve, reject) => {
            const server = app.listen(
                port,
                "0.0.0.0",
                () => resolve(server)
            );

            server.on("error", reject);
        });

        base_url = `http://127.0.0.1:${port}`;

        console.log("\n========================================================");
        console.log("EDUAI FULL PAYMENT JOURNEY TEST");
        console.log("========================================================");
        console.log(`Database: ${mongoose.connection.name}`);
        console.log(`Local API: ${base_url}`);
        console.log(`Kashier mode: ${process.env.KASHIER_MODE}`);
        console.log("Keep ngrok running and forwarding to this port.");
        console.log(
            "Do not run npm run dev at the same time on the same port.\n"
        );

        // --------------------------------------------------
        // 1. TEMPORARY USERS
        // --------------------------------------------------

        const admin_jar = create_cookie_jar();
        const teacher_jar = create_cookie_jar();
        const student_a_jar = create_cookie_jar();
        const student_b_jar = create_cookie_jar();
        const guest_jar = create_cookie_jar();

        const admin = await create_admin();
        await authenticate_seeded_admin(admin, admin_jar);

        const teacher = await register_user(
            "teacher",
            `Payment E2E Teacher ${suffix}`,
            `payment-e2e-teacher-${suffix}@example.test`,
            teacher_jar
        );

        const student_a = await register_user(
            "student",
            `Payment E2E Student A ${suffix}`,
            `payment-e2e-student-a-${suffix}@example.test`,
            student_a_jar
        );

        const student_b = await register_user(
            "student",
            `Payment E2E Student B ${suffix}`,
            `payment-e2e-student-b-${suffix}@example.test`,
            student_b_jar
        );

        // --------------------------------------------------
        // 2. ROLES AND TEACHER APPROVAL
        // --------------------------------------------------

        await run_test(
            "Pending teacher cannot create a course",
            async () => {
                await must_request(
                    "Pending teacher course creation must be denied",
                    "POST",
                    "/api/courses/create_course",
                    403,
                    {
                        jar: teacher_jar,
                        body: {
                            title: "Not Approved Course",
                            description: "This must be rejected",
                            class_id: new mongoose.Types.ObjectId().toString(),
                            subject_id: new mongoose.Types.ObjectId().toString(),
                            price: 100
                        }
                    }
                );
            }
        );

        await run_test(
            "Student cannot create a Class",
            async () => {
                await must_request(
                    "Student class creation must be denied",
                    "POST",
                    "/api/classes/create_class",
                    403,
                    {
                        jar: student_a_jar,
                        body: {
                            name: `Forbidden Class ${suffix}`,
                            education_stage: "preparatory"
                        }
                    }
                );
            }
        );

        await run_test(
            "Student cannot approve a teacher",
            async () => {
                await must_request(
                    "Student teacher approval must be denied",
                    "PATCH",
                    `/api/users/approve_teacher/${teacher._id}`,
                    403,
                    { jar: student_a_jar }
                );
            }
        );

        await must_request(
            "Admin approves teacher",
            "PATCH",
            `/api/users/approve_teacher/${teacher._id}`,
            200,
            { jar: admin_jar }
        );

        teacher_jar.clear();

        await login_user(teacher.email, teacher_jar);

        await run_test(
            "Approved teacher profile is approved",
            async () => {
                const response = await must_request(
                    "Approved teacher profile",
                    "GET",
                    "/api/users/me",
                    200,
                    { jar: teacher_jar }
                );

                assert.equal(
                    response.body.data.approval_status,
                    "approved"
                );
            }
        );

        // --------------------------------------------------
        // 3. ADMIN CREATES CLASS AND SUBJECT
        // --------------------------------------------------

        const { class_data, subject } =
            await create_class_and_subject(admin_jar);

        await run_test(
            "Public catalog exposes the new Class and Subject",
            async () => {
                const response = await must_request(
                    "Public class list",
                    "GET",
                    "/api/classes/get_all_classes?education_stage=preparatory",
                    200,
                    { jar: guest_jar }
                );

                const found_class = response.body.data.find(
                    (item) => item._id === class_data._id
                );

                assert.ok(found_class);

                assert.ok(
                    found_class.subjects.some(
                        (item) => item._id === subject._id
                    )
                );
            }
        );

        // --------------------------------------------------
        // 4. TEACHER CREATES COURSES AND LESSONS
        // --------------------------------------------------

        const main_course = await create_course(
            teacher_jar,
            class_data._id,
            subject._id,
            `Main Payment Course ${suffix}`,
            350
        );

        const decline_course = await create_course(
            teacher_jar,
            class_data._id,
            subject._id,
            `Decline Test Course ${suffix}`,
            275
        );

        const main_lessons = await create_course_lessons(
            teacher_jar,
            main_course._id,
            "Main"
        );

        const decline_lessons = await create_course_lessons(
            teacher_jar,
            decline_course._id,
            "Decline"
        );

        await run_test(
            "Teacher can see own course lessons",
            async () => {
                const response = await must_request(
                    "Teacher lesson list",
                    "GET",
                    `/api/lessons/get_my_course_lessons/${main_course._id}`,
                    200,
                    { jar: teacher_jar }
                );

                assert.equal(response.body.data.length, 2);
            }
        );

        // --------------------------------------------------
        // 5. ACCESS BEFORE PAYMENT
        // --------------------------------------------------

        await run_test(
            "Guest can watch free preview",
            async () => {
                await must_request(
                    "Guest free lesson playback",
                    "GET",
                    `/api/lessons/get_lesson_playback/${main_lessons.free_lesson._id}`,
                    200,
                    { jar: guest_jar }
                );
            }
        );

        await run_test(
            "Guest cannot watch paid lesson",
            async () => {
                await must_request(
                    "Guest paid playback must require login",
                    "GET",
                    `/api/lessons/get_lesson_playback/${main_lessons.paid_lesson._id}`,
                    401,
                    { jar: guest_jar }
                );
            }
        );

        await run_test(
            "Student without subscription cannot watch paid content",
            async () => {
                await must_request(
                    "Unsubscribed student paid playback must be denied",
                    "GET",
                    `/api/lessons/get_lesson_playback/${main_lessons.paid_lesson._id}`,
                    403,
                    { jar: student_a_jar }
                );
            }
        );

        await run_test(
            "Student can watch free preview before buying",
            async () => {
                await must_request(
                    "Student free preview playback",
                    "GET",
                    `/api/lessons/get_lesson_playback/${main_lessons.free_lesson._id}`,
                    200,
                    { jar: student_a_jar }
                );
            }
        );

        // --------------------------------------------------
        // 6. PAYMENT API SECURITY
        // --------------------------------------------------

        await run_test(
            "Unauthenticated visitor cannot create Payment",
            async () => {
                await must_request(
                    "Unauthenticated payment creation",
                    "POST",
                    "/api/payments/create_payment",
                    401,
                    {
                        body: { course_id: main_course._id }
                    }
                );
            }
        );

        await run_test(
            "Teacher cannot create student Payment",
            async () => {
                await must_request(
                    "Teacher payment creation",
                    "POST",
                    "/api/payments/create_payment",
                    403,
                    {
                        jar: teacher_jar,
                        body: { course_id: main_course._id }
                    }
                );
            }
        );

        await run_test(
            "Student cannot inject their own amount",
            async () => {
                await must_request(
                    "Client amount injection",
                    "POST",
                    "/api/payments/create_payment",
                    400,
                    {
                        jar: student_a_jar,
                        body: {
                            course_id: main_course._id,
                            amount: 1,
                            currency: "EGP"
                        }
                    }
                );
            }
        );

        await run_test(
            "Student cannot inject payment status",
            async () => {
                await must_request(
                    "Client payment status injection",
                    "POST",
                    "/api/payments/create_payment",
                    400,
                    {
                        jar: student_a_jar,
                        body: {
                            course_id: main_course._id,
                            status: "succeeded"
                        }
                    }
                );
            }
        );

        await run_test(
            "Invalid course ID is rejected",
            async () => {
                await must_request(
                    "Invalid course ID",
                    "POST",
                    "/api/payments/create_payment",
                    400,
                    {
                        jar: student_a_jar,
                        body: {
                            course_id: "not-an-object-id"
                        }
                    }
                );
            }
        );

        // --------------------------------------------------
        // 7. SAME STUDENT DUPLICATE CLICK + TWO STUDENTS
        // --------------------------------------------------

        const [
            student_a_first,
            student_a_second,
            student_b_first
        ] = await Promise.all([
            request(
                "POST",
                "/api/payments/create_payment",
                {
                    jar: student_a_jar,
                    body: { course_id: main_course._id }
                }
            ),
            request(
                "POST",
                "/api/payments/create_payment",
                {
                    jar: student_a_jar,
                    body: { course_id: main_course._id }
                }
            ),
            request(
                "POST",
                "/api/payments/create_payment",
                {
                    jar: student_b_jar,
                    body: { course_id: main_course._id }
                }
            )
        ]);

        await run_test(
            "Same student double-click creates only one pending Payment",
            async () => {
                const allowed_statuses = [200, 201, 409];

                assert.ok(allowed_statuses.includes(student_a_first.status));
                assert.ok(allowed_statuses.includes(student_a_second.status));

                assert.ok(
                    [student_a_first, student_a_second].some(
                        (item) => item.status === 200 || item.status === 201
                    ),
                    "At least one request should create or reuse the payment session"
                );

                const pending_payments = await Payment.find({
                    student: student_a._id,
                    course: main_course._id,
                    status: "pending"
                });

                assert.equal(
                    pending_payments.length,
                    1,
                    "Only one pending payment may exist for this student and course"
                );
            }
        );

        await run_test(
            "Two different students receive independent payment attempts",
            async () => {
                assert.ok(
                    [200, 201].includes(student_b_first.status),
                    `Student B payment creation returned ${student_b_first.status}: ${JSON.stringify(student_b_first.body)}`
                );

                const payments_a = await Payment.find({
                    student: student_a._id,
                    course: main_course._id
                });

                const payments_b = await Payment.find({
                    student: student_b._id,
                    course: main_course._id
                });

                assert.equal(payments_a.length, 1);
                assert.equal(payments_b.length, 1);

                assert.notEqual(
                    payments_a[0].merchant_order_id,
                    payments_b[0].merchant_order_id,
                    "Each student must have a unique merchant order ID"
                );
            }
        );

        const student_a_payment_doc = await Payment.findOne({
            student: student_a._id,
            course: main_course._id,
            status: "pending"
        }).select("+checkout_url");

        const student_b_payment_doc = await Payment.findOne({
            student: student_b._id,
            course: main_course._id,
            status: "pending"
        }).select("+checkout_url");

        assert.ok(student_a_payment_doc);
        assert.ok(student_b_payment_doc);

        assert.ok(student_a_payment_doc.checkout_url);
        assert.ok(student_b_payment_doc.checkout_url);

        created_payment_ids.push(
            student_a_payment_doc._id.toString(),
            student_b_payment_doc._id.toString()
        );

        await run_test(
            "Each student can read only their own Payment",
            async () => {
                const own_payment = await get_payment(
                    student_a_jar,
                    student_a_payment_doc._id
                );

                assert.equal(own_payment.amount, main_course.price);

                await must_request(
                    "Student B cannot read Student A payment",
                    "GET",
                    `/api/payments/get_my_payment/${student_a_payment_doc._id}`,
                    404,
                    { jar: student_b_jar }
                );
            }
        );

        await run_test(
            "Teacher cannot read student payment history",
            async () => {
                await must_request(
                    "Teacher payment history",
                    "GET",
                    "/api/payments/get_my_payments?page=1&limit=10",
                    403,
                    { jar: teacher_jar }
                );
            }
        );

        await run_test(
            "Student payment history is scoped to logged-in student",
            async () => {
                const response = await must_request(
                    "Student A payment history",
                    "GET",
                    "/api/payments/get_my_payments?page=1&limit=20",
                    200,
                    { jar: student_a_jar }
                );

                assert.ok(Array.isArray(response.body.data.payments));

                assert.ok(
                    response.body.data.payments.every(
                        (item) =>
                            item.student === undefined ||
                            item.student.toString() === student_a._id
                    )
                );
            }
        );

        // --------------------------------------------------
        // 8. WEBHOOK SECURITY
        // --------------------------------------------------

        await run_test(
            "Malformed webhook payload is rejected",
            async () => {
                await must_request(
                    "Malformed webhook",
                    "POST",
                    "/api/payments/kashier_webhook",
                    400,
                    {
                        body: {
                            event: "pay",
                            data: {}
                        }
                    }
                );
            }
        );

        await run_test(
            "Webhook with invalid signature is rejected",
            async () => {
                const payload = create_webhook_payload(
                    student_a_payment_doc
                );

                await must_request(
                    "Invalid webhook signature",
                    "POST",
                    "/api/payments/kashier_webhook",
                    401,
                    {
                        body: payload,
                        headers: {
                            "x-kashier-signature": "0".repeat(64)
                        }
                    }
                );
            }
        );

        await run_test(
            "Signed PENDING webhook does not create a subscription",
            async () => {
                const payload = create_webhook_payload(
                    student_a_payment_doc,
                    {
                        status: "PENDING",
                        transactionId: `TX-PENDING-${suffix}`,
                        transactionResponseCode: "09"
                    }
                );

                const signature = create_signed_webhook(payload.data);

                await must_request(
                    "Pending webhook",
                    "POST",
                    "/api/payments/kashier_webhook",
                    200,
                    {
                        body: payload,
                        headers: {
                            "x-kashier-signature": signature
                        }
                    }
                );

                const subscription_count = await Subscription.countDocuments({
                    student: student_a._id,
                    course: main_course._id
                });

                assert.equal(subscription_count, 0);
            }
        );

        await run_test(
            "Validly signed webhook with unknown merchant order is rejected",
            async () => {
                const payload = create_webhook_payload(
                    student_a_payment_doc,
                    {
                        merchantOrderId: `UNKNOWN-${suffix}`,
                        transactionId: `TX-UNKNOWN-${suffix}`
                    }
                );

                const signature = create_signed_webhook(payload.data);

                await must_request(
                    "Unknown payment order",
                    "POST",
                    "/api/payments/kashier_webhook",
                    404,
                    {
                        body: payload,
                        headers: {
                            "x-kashier-signature": signature
                        }
                    }
                );
            }
        );

        await run_test(
            "Signed webhook with tampered amount is rejected",
            async () => {
                const payload = create_webhook_payload(
                    student_a_payment_doc,
                    {
                        amount: student_a_payment_doc.amount + 1
                    }
                );

                const signature = create_signed_webhook(payload.data);

                await must_request(
                    "Webhook amount mismatch",
                    "POST",
                    "/api/payments/kashier_webhook",
                    409,
                    {
                        body: payload,
                        headers: {
                            "x-kashier-signature": signature
                        }
                    }
                );
            }
        );

        // This test exposes a current implementation gap:
        // payment.service.js ignores non-"pay" events before verifying signatures.
        await run_test(
            "Non-payment webhook with invalid signature is rejected",
            async () => {
                const payload = create_webhook_payload(
                    student_a_payment_doc
                );

                payload.event = "refund";

                await must_request(
                    "Unsigned refund webhook",
                    "POST",
                    "/api/payments/kashier_webhook",
                    401,
                    {
                        body: payload,
                        headers: {
                            "x-kashier-signature": "0".repeat(64)
                        }
                    }
                );
            }
        );

        // --------------------------------------------------
        // 9. TWO REAL KASHIER TEST CHECKOUTS
        // --------------------------------------------------

        await prompt_to_finish_checkouts(
            [
                {
                    label: "STUDENT A — Main course payment",
                    payment_id: student_a_payment_doc._id.toString(),
                    checkout_url: student_a_payment_doc.checkout_url
                },
                {
                    label: "STUDENT B — Same course, independent payment",
                    payment_id: student_b_payment_doc._id.toString(),
                    checkout_url: student_b_payment_doc.checkout_url
                }
            ],
            "For both approved test payments use: 5123450000000008 | expiry 06/25 | CVV 100 | John Doe."
        );

        const [
            student_a_paid_result,
            student_b_paid_result
        ] = await Promise.all([
            run_test(
                "Student A payment receives successful Webhook",
                async () => {
                    const result = await wait_for_payment_status(
                        student_a_jar,
                        student_a_payment_doc._id,
                        ["succeeded"],
                        120000
                    );

                    assert.equal(result.status, "succeeded");

                    return result;
                }
            ),

            run_test(
                "Student B payment receives successful Webhook",
                async () => {
                    const result = await wait_for_payment_status(
                        student_b_jar,
                        student_b_payment_doc._id,
                        ["succeeded"],
                        120000
                    );

                    assert.equal(result.status, "succeeded");

                    return result;
                }
            )
        ]);

        await run_test(
            "Two students receive two separate subscriptions",
            async () => {
                assert.ok(
                    student_a_paid_result.ok,
                    "Student A payment did not complete"
                );

                assert.ok(
                    student_b_paid_result.ok,
                    "Student B payment did not complete"
                );

                const [
                    subscription_a,
                    subscription_b
                ] = await Promise.all([
                    Subscription.find({
                        student: student_a._id,
                        course: main_course._id
                    }),

                    Subscription.find({
                        student: student_b._id,
                        course: main_course._id
                    })
                ]);

                assert.equal(subscription_a.length, 1);
                assert.equal(subscription_b.length, 1);

                assert.notEqual(
                    subscription_a[0]._id.toString(),
                    subscription_b[0]._id.toString()
                );
            }
        );

        await run_test(
            "Successful payment unlocks paid lesson for Student A",
            async () => {
                await must_request(
                    "Student A paid lesson playback",
                    "GET",
                    `/api/lessons/get_lesson_playback/${main_lessons.paid_lesson._id}`,
                    200,
                    { jar: student_a_jar }
                );
            }
        );

        await run_test(
            "Successful payment unlocks paid lesson for Student B",
            async () => {
                await must_request(
                    "Student B paid lesson playback",
                    "GET",
                    `/api/lessons/get_lesson_playback/${main_lessons.paid_lesson._id}`,
                    200,
                    { jar: student_b_jar }
                );
            }
        );

        await run_test(
            "Student with active subscription cannot buy same course again",
            async () => {
                await must_request(
                    "Duplicate purchase after subscription",
                    "POST",
                    "/api/payments/create_payment",
                    409,
                    {
                        jar: student_a_jar,
                        body: {
                            course_id: main_course._id
                        }
                    }
                );
            }
        );

        // --------------------------------------------------
        // 10. REPLAY THE SAME SUCCESSFUL WEBHOOK
        // --------------------------------------------------

        await run_test(
            "Replaying successful Webhook does not create a second subscription",
            async () => {
                const stored_payment = await Payment.findById(
                    student_a_payment_doc._id
                ).select("+processed_webhook_events");

                assert.ok(stored_payment.provider_transaction_id);

                assert.ok(
                    stored_payment.processed_webhook_events.includes(
                        `${stored_payment.provider_transaction_id}:SUCCESS`
                    ),
                    "Successful webhook event was not recorded for idempotency"
                );

                const payload = create_webhook_payload(
                    stored_payment,
                    {
                        amount: stored_payment.amount,
                        status: "SUCCESS",
                        transactionId: stored_payment.provider_transaction_id,
                        transactionResponseCode: "00"
                    }
                );

                const signature = create_signed_webhook(payload.data);

                await must_request(
                    "Duplicate webhook",
                    "POST",
                    "/api/payments/kashier_webhook",
                    409,
                    {
                        body: payload,
                        headers: {
                            "x-kashier-signature": signature
                        }
                    }
                );

                const count = await Subscription.countDocuments({
                    student: student_a._id,
                    course: main_course._id
                });

                assert.equal(count, 1);
            }
        );

        // --------------------------------------------------
        // 11. DECLINED PAYMENT
        // --------------------------------------------------

        const declined_payment_response = await must_request(
            "Student A creates payment for decline-test course",
            "POST",
            "/api/payments/create_payment",
            201,
            {
                jar: student_a_jar,
                body: {
                    course_id: decline_course._id
                }
            }
        );

        assert_success(declined_payment_response.body);

        const declined_payment_id =
            declined_payment_response.body.data._id;

        const declined_checkout_url =
            declined_payment_response.body.data.checkout_url;

        assert.ok(declined_checkout_url);

        created_payment_ids.push(declined_payment_id);

        await prompt_to_finish_checkouts(
            [
                {
                    label: "STUDENT A — Declined payment test",
                    payment_id: declined_payment_id,
                    checkout_url: declined_checkout_url
                }
            ],
            "To simulate a decline use: 5123450000000008 | expiry 05/25 | CVV 100."
        );

        const declined_result = await run_test(
            "Declined payment becomes failed and does not create subscription",
            async () => {
                const result = await wait_for_payment_status(
                    student_a_jar,
                    declined_payment_id,
                    ["failed", "expired"],
                    120000
                );

                const subscription_count = await Subscription.countDocuments({
                    student: student_a._id,
                    course: decline_course._id
                });

                assert.equal(subscription_count, 0);

                assert.ok(
                    ["failed", "expired"].includes(result.status)
                );
            }
        );

        await run_test(
            "Declined payment does not unlock the paid lesson",
            async () => {
                await must_request(
                    "Declined course paid lesson",
                    "GET",
                    `/api/lessons/get_lesson_playback/${decline_lessons.paid_lesson._id}`,
                    403,
                    { jar: student_a_jar }
                );
            }
        );

        await run_test(
            "Student can retry after confirmed failed payment",
            async () => {
                assert.ok(
                    declined_result.ok,
                    "Decline test did not complete successfully"
                );

                const retry_response = await must_request(
                    "Retry after confirmed failed payment",
                    "POST",
                    "/api/payments/create_payment",
                    201,
                    {
                        jar: student_a_jar,
                        body: {
                            course_id: decline_course._id
                        }
                    }
                );

                assert.notEqual(
                    retry_response.body.data.merchant_order_id,
                    declined_payment_response.body.data.merchant_order_id
                );

                created_payment_ids.push(
                    retry_response.body.data._id
                );
            }
        );

        // --------------------------------------------------
        // 12. KNOWN UNIMPLEMENTED SCENARIOS
        // --------------------------------------------------

        skipped += 1;

        console.log(
            "\x1b[33mSKIP\x1b[0m UNKNOWN result: current Payment Model has no unknown/reconciliation_required state and no order-reconciliation service."
        );

        skipped += 1;

        console.log(
            "\x1b[33mSKIP\x1b[0m Refund / chargeback: refund workflow is outside the current MVP scope."
        );

        skipped += 1;

        console.log(
            "\x1b[33mSKIP\x1b[0m Subscription GET API: uploaded source has a Subscription Model but no Subscription router/controller/service endpoint."
        );

        skipped += 1;

        console.log(
            "\x1b[33mSKIP\x1b[0m InstaPay: current Payment Session allows card,wallet only; direct InstaPay integration is not implemented."
        );

        console.log(
            "\nFull payment journey reached the end of supported test cases."
        );

    } catch (error) {
        failed += 1;

        console.error(
            "\n[FATAL TEST ERROR]",
            error.message
        );

        process.exitCode = 1;

    } finally {
        if (app_server) {
            await new Promise((resolve) => app_server.close(resolve));
        }

        if (mongoose.connection.readyState === 1) {
            try {
                await cleanup_test_data();
            } catch (cleanup_error) {
                console.error(
                    "[CLEANUP ERROR]",
                    cleanup_error.message
                );

                process.exitCode = 1;
            }
        }

        if (mongoose.connection.readyState !== 0) {
            await mongoose.disconnect();
        }

        console.log("\n========================================================");
        console.log("EDUAI PAYMENT E2E RESULTS");
        console.log("========================================================");
        console.log(`Passed:  ${passed}`);
        console.log(`Failed:  ${failed}`);
        console.log(`Skipped: ${skipped}`);
        console.log(`Total:   ${passed + failed + skipped}`);
        console.log("========================================================\n");

        if (failed > 0) {
            process.exitCode = 1;
        }
    }
}

main();

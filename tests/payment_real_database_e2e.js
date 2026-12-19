
require("dotenv").config();

const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const mongoose = require("mongoose");
const readline = require("node:readline/promises");
const { stdin, stdout } = require("node:process");

const ACCESS_COOKIE_NAME = "eduai_token";
const REFRESH_COOKIE_NAME = "eduai_refresh_token";

const COOKIE_PATHS = {
    [ACCESS_COOKIE_NAME]: "/api",
    [REFRESH_COOKIE_NAME]: "/api/users/refresh"
};

const created_records = {
    users: [],
    classes: [],
    courses: [],
    lessons: [],
    payments: [],
    subscriptions: []
};

let User;
let Payment;
let Subscription;

let base_url;
let suffix;
let test_password;
let admin_user;
let teacher;
let student_a;
let student_b;
let class_data;
let subject;
let main_course;
let decline_course;
let main_lessons;
let decline_lessons;
let student_a_payment;
let student_b_payment;

let passed = 0;
let failed = 0;
let skipped = 0;

const failures = [];

// --------------------------------------------------
// GENERAL HELPERS
// --------------------------------------------------

function delay(milliseconds) {
    return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

function create_cookie_jar() {
    return new Map();
}

function get_database_name(mongo_url) {
    let parsed_url;

    try {
        parsed_url = new URL(mongo_url);
    } catch (error) {
        throw new Error("MONGO_URL is not a valid MongoDB connection URL");
    }

    if (!["mongodb:", "mongodb+srv:"].includes(parsed_url.protocol)) {
        throw new Error("MONGO_URL must use mongodb:// or mongodb+srv://");
    }

    return decodeURIComponent(
        parsed_url.pathname.replace(/^\//, "").split("/")[0] || ""
    );
}

function make_unique_suffix() {
    return `${Date.now()}-${crypto.randomBytes(4).toString("hex")}`;
}

function record_id(collection_name, id) {
    if (!id) return;

    const value = String(id);

    if (!created_records[collection_name].includes(value)) {
        created_records[collection_name].push(value);
    }
}

function print_created_records() {
    console.log("\nCREATED DATABASE RECORDS (PRESERVED)");
    console.log("-----------------------------------");

    for (const [collection_name, ids] of Object.entries(created_records)) {
        console.log(`${collection_name}: ${ids.length}`);

        for (const id of ids) {
            console.log(`  ${id}`);
        }
    }
}

// --------------------------------------------------
// ENVIRONMENT SAFETY
// --------------------------------------------------

function validate_environment() {
    if (process.env.RUN_EDUAI_REAL_DB_PAYMENT_E2E !== "true") {
        throw new Error(
            "Set RUN_EDUAI_REAL_DB_PAYMENT_E2E=true to confirm this real-database test"
        );
    }

    if (process.env.E2E_ALLOW_REAL_DB_WRITES !== "true") {
        throw new Error(
            "Set E2E_ALLOW_REAL_DB_WRITES=true only after confirming the selected database is your development database"
        );
    }

    if (process.env.NODE_ENV === "production") {
        throw new Error("Refusing to run against NODE_ENV=production");
    }

    if (process.env.KASHIER_MODE !== "test") {
        throw new Error("KASHIER_MODE must be exactly test");
    }

    const required_variables = [
        "MONGO_URL",
        "ADMIN_EMAIL",
        "ADMIN_PASSWORD",
        "JWT_SECRET",
        "KASHIER_PAYMENT_API_KEY",
        "KASHIER_SECRET_KEY",
        "KASHIER_MID",
        "KASHIER_MERCHANT_REDIRECT_URL",
        "KASHIER_WEBHOOK_URL",
        "E2E_EXPECTED_DB_NAME"
    ];

    for (const name of required_variables) {
        if (!process.env[name]) {
            throw new Error(`${name} is missing from .env`);
        }
    }

    const database_name = get_database_name(process.env.MONGO_URL);
    const expected_database_name = process.env.E2E_EXPECTED_DB_NAME.trim();

    if (!database_name) {
        throw new Error("MONGO_URL must include an explicit database name");
    }

    // This value must be a database name only. Do not print connection URLs
    // or credentials when a safety check fails.
    if (
        expected_database_name.includes("://") ||
        !/^[a-zA-Z0-9_-]+$/.test(expected_database_name)
    ) {
        throw new Error(
            "E2E_EXPECTED_DB_NAME must contain only the database name (for example: eduai-backend), not a MongoDB connection URL. Connection details are never printed."
        );
    }

    if (database_name !== expected_database_name) {
        throw new Error(
            "Database safety check failed: MONGO_URL and E2E_EXPECTED_DB_NAME do not select the same database. Check both settings; connection details are omitted."
        );
    }

    if (/prod(uction)?/i.test(database_name)) {
        throw new Error(
            "Refusing to run against a database whose name looks like production"
        );
    }

    const admin_id = process.env.E2E_ADMIN_ID;

    if (admin_id && !/^[a-fA-F0-9]{24}$/.test(admin_id)) {
        throw new Error("E2E_ADMIN_ID must be a valid MongoDB ObjectId");
    }

    const configured_webhook_timeout = process.env.E2E_PAYMENT_WEBHOOK_TIMEOUT_MS;
    const webhook_timeout_ms = configured_webhook_timeout
        ? Number(configured_webhook_timeout)
        : 300000;

    if (
        !Number.isSafeInteger(webhook_timeout_ms) ||
        webhook_timeout_ms < 30000 ||
        webhook_timeout_ms > 900000
    ) {
        throw new Error(
            "E2E_PAYMENT_WEBHOOK_TIMEOUT_MS must be an integer between 30000 and 900000 milliseconds"
        );
    }

    process.env.E2E_PAYMENT_WEBHOOK_TIMEOUT_MS = String(webhook_timeout_ms);

    base_url = process.env.E2E_BASE_URL || "http://127.0.0.1:5000";

    const parsed_base_url = new URL(base_url);

    if (
        !["localhost", "127.0.0.1"].includes(parsed_base_url.hostname) ||
        !["http:", "https:"].includes(parsed_base_url.protocol)
    ) {
        throw new Error(
            "E2E_BASE_URL must point to your local EduAI server (localhost or 127.0.0.1)"
        );
    }

    const redirect_url = new URL(process.env.KASHIER_MERCHANT_REDIRECT_URL);
    const webhook_url = new URL(process.env.KASHIER_WEBHOOK_URL);

    if (redirect_url.protocol !== "https:") {
        throw new Error("KASHIER_MERCHANT_REDIRECT_URL must use HTTPS");
    }

    if (
        webhook_url.protocol !== "https:" ||
        ["localhost", "127.0.0.1", "::1"].includes(webhook_url.hostname)
    ) {
        throw new Error("KASHIER_WEBHOOK_URL must be a public HTTPS URL");
    }

    if (process.env.KASHIER_SECRET_KEY.startsWith("ksk_live_")) {
        throw new Error("A live Kashier Secret Key cannot be used for this test");
    }

    if (!process.env.KASHIER_MID.startsWith("MID-")) {
        throw new Error("KASHIER_MID must start with MID-");
    }

    return database_name;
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
            path: COOKIE_PATHS[cookie_name]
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
// HTTP REQUESTS
// --------------------------------------------------

async function request(method, request_path, options = {}) {
    const jar = options.jar || create_cookie_jar();
    const headers = { ...(options.headers || {}) };

    const path_without_query = request_path.split("?")[0];
    const cookie_header = create_cookie_header(jar, path_without_query);

    if (cookie_header) {
        headers.Cookie = cookie_header;
    }

    const request_options = {
        method,
        headers,
        signal: AbortSignal.timeout(options.timeout_ms || 30000)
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

async function must_request(
    name,
    method,
    request_path,
    expected_status,
    options = {}
) {
    const response = await request(method, request_path, options);

    assert.equal(
        response.status,
        expected_status,
        `${name}: expected HTTP ${expected_status}, received ${response.status}. Response: ${JSON.stringify(response.body)}`
    );

    return response;
}

function assert_success(body) {
    assert.equal(body?.success, true, "Response success must be true");

    assert.ok(
        body.data !== undefined,
        "Response data is missing"
    );
}

// --------------------------------------------------
// TEST RUNNER
// --------------------------------------------------

async function run_test(name, callback) {
    try {
        await callback();

        passed += 1;

        console.log(`\x1b[32mPASS\x1b[0m ${name}`);

        return true;

    } catch (error) {
        failed += 1;

        failures.push({
            name,
            message: error.message
        });

        console.log(`\x1b[31mFAIL\x1b[0m ${name}`);
        console.log(`     ${error.message}`);

        return false;
    }
}

async function run_critical_test(name, callback) {
    try {
        await callback();

        passed += 1;

        console.log(`\x1b[32mPASS\x1b[0m ${name}`);

    } catch (error) {
        failed += 1;

        failures.push({
            name,
            message: error.message
        });

        console.log(`\x1b[31mFAIL\x1b[0m ${name}`);
        console.log(`     ${error.message}`);

        const critical_error = new Error(
            `Critical test failed: ${name}. ${error.message}`
        );

        critical_error.is_recorded_test_failure = true;
        throw critical_error;
    }
}

// --------------------------------------------------
// AUTHENTICATION
// --------------------------------------------------

async function login(email, password, jar, expected_role) {
    const response = await must_request(
        `${expected_role} login`,
        "POST",
        "/api/users/login",
        200,
        {
            jar,
            body: {
                email,
                password
            }
        }
    );

    assert_success(response.body);

    assert.equal(
        response.body.data.role,
        expected_role
    );

    assert.ok(
        jar.has(ACCESS_COOKIE_NAME),
        "Access cookie was not set"
    );

    assert.ok(
        jar.has(REFRESH_COOKIE_NAME),
        "Refresh cookie was not set"
    );

    return response.body.data;
}

async function register_user(role, name, email, password, jar) {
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
                password
            }
        }
    );

    assert_success(response.body);
    assert.equal(response.body.data.role, role);

    assert.ok(
        jar.has(ACCESS_COOKIE_NAME),
        `${role} access cookie was not set`
    );

    assert.ok(
        jar.has(REFRESH_COOKIE_NAME),
        `${role} refresh cookie was not set`
    );

    record_id("users", response.body.data._id);

    return response.body.data;
}

// --------------------------------------------------
// COURSE / LESSON FIXTURES THROUGH REAL APIS
// --------------------------------------------------

async function create_class_and_subject(admin_jar) {
    const class_response = await must_request(
        "Admin creates E2E class",
        "POST",
        "/api/classes/create_class",
        201,
        {
            jar: admin_jar,
            body: {
                name: `PAYMENT E2E Class ${suffix}`,
                education_stage: "preparatory",
                subjects: []
            }
        }
    );

    assert_success(class_response.body);

    const created_class = class_response.body.data;

    record_id("classes", created_class._id);

    const subject_response = await must_request(
        "Admin adds E2E subject",
        "POST",
        `/api/classes/add_subject/${created_class._id}`,
        201,
        {
            jar: admin_jar,
            body: {
                name: `PAYMENT E2E Mathematics ${suffix}`
            }
        }
    );

    assert_success(subject_response.body);

    const created_subject = subject_response.body.data.subjects.find(
        (item) => item.name === `PAYMENT E2E Mathematics ${suffix}`
    );

    assert.ok(
        created_subject,
        "Created subject was not returned"
    );

    return {
        class_data: created_class,
        subject: created_subject
    };
}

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
                description: `Temporary real-database E2E course ${suffix}`,
                class_id,
                subject_id,
                term: "First Term",
                academic_year: "2026-2027",
                price
            }
        }
    );

    assert_success(response.body);

    record_id("courses", response.body.data._id);

    return response.body.data;
}

async function create_lessons(teacher_jar, course_id, name_prefix) {
    const free_response = await must_request(
        `${name_prefix} free lesson creation`,
        "POST",
        "/api/lessons/create_lesson",
        201,
        {
            jar: teacher_jar,
            body: {
                course_id,
                title: `${name_prefix} Free Preview`,
                description: "Temporary E2E free preview",
                order: 1,
                video_provider: "test_provider",
                video_asset_id: `e2e-free-${suffix}-${name_prefix}`
            }
        }
    );

    assert_success(free_response.body);

    record_id("lessons", free_response.body.data._id);

    const paid_response = await must_request(
        `${name_prefix} paid lesson creation`,
        "POST",
        "/api/lessons/create_lesson",
        201,
        {
            jar: teacher_jar,
            body: {
                course_id,
                title: `${name_prefix} Paid Lesson`,
                description: "Temporary E2E paid lesson",
                order: 2,
                video_provider: "test_provider",
                video_asset_id: `e2e-paid-${suffix}-${name_prefix}`
            }
        }
    );

    assert_success(paid_response.body);

    record_id("lessons", paid_response.body.data._id);

    return {
        free_lesson: free_response.body.data,
        paid_lesson: paid_response.body.data
    };
}

// --------------------------------------------------
// PAYMENT HELPERS
// --------------------------------------------------

async function create_payment(student_jar, course_id) {
    const response = await request(
        "POST",
        "/api/payments/create_payment",
        {
            jar: student_jar,
            body: {
                course_id
            },
            timeout_ms: 45000
        }
    );

    assert.ok(
        [200, 201].includes(response.status),
        `Payment creation failed: HTTP ${response.status}: ${JSON.stringify(response.body)}`
    );

    assert_success(response.body);

    return response.body.data;
}

async function read_payment(student_jar, payment_id) {
    const response = await must_request(
        "Student reads own payment",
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
    expected_statuses,
    timeout_ms = Number(process.env.E2E_PAYMENT_WEBHOOK_TIMEOUT_MS || 300000)
) {
    const start = Date.now();

    let last_status = "unknown";
    let last_request_error = null;

    while (Date.now() - start < timeout_ms) {
        let response;

        try {
            response = await request(
                "GET",
                `/api/payments/get_my_payment/${payment_id}`,
                {
                    jar: student_jar,
                    timeout_ms: 15000
                }
            );
        } catch (error) {
            last_request_error = error.message;
            await delay(2500);
            continue;
        }

        if (response.status === 200 && response.body?.data) {
            last_status = response.body.data.status;
            last_request_error = null;

            if (expected_statuses.includes(last_status)) {
                return response.body.data;
            }

            if (["succeeded", "failed", "expired"].includes(last_status)) {
                throw new Error(
                    `Payment ${payment_id} reached terminal status '${last_status}', but expected [${expected_statuses.join(", ")}]`
                );
            }
        } else if (response.status >= 400 && response.status < 500) {
            throw new Error(
                `Could not read payment ${payment_id}: HTTP ${response.status}: ${JSON.stringify(response.body)}`
            );
        } else {
            last_request_error = `Payment status API returned HTTP ${response.status}`;
        }

        await delay(2500);
    }

    const elapsed_seconds = Math.round((Date.now() - start) / 1000);
    const request_error_message = last_request_error
        ? ` Last API error: ${last_request_error}.`
        : "";

    throw new Error(
        `Payment ${payment_id} did not reach [${expected_statuses.join(", ")}] within ${elapsed_seconds} seconds. Last status: ${last_status}.${request_error_message} Check Kashier webhook delivery history and server logs.`
    );
}

function create_webhook_payload(payment, overrides = {}) {
    const data = {
        amount: payment.amount,
        currency: payment.currency,
        merchantOrderId: payment.merchant_order_id,
        status: "SUCCESS",
        transactionId: payment.provider_transaction_id ||
            `E2E-FAKE-${suffix}`,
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

function sign_webhook_data(data) {
    const api_key = process.env.KASHIER_PAYMENT_API_KEY;

    const payload = [...data.signatureKeys]
        .sort()
        .map(
            (key) => `${key}=${encodeURIComponent(String(data[key]))}`
        )
        .join("&");

    return crypto
        .createHmac("sha256", api_key)
        .update(payload)
        .digest("hex");
}

async function get_pending_payment_record(student_id, course_id) {
    const payment = await Payment.findOne({
        student: student_id,
        course: course_id,
        status: "pending"
    }).select("+checkout_url");

    assert.ok(
        payment,
        "Pending Payment record was not found"
    );

    assert.ok(
        payment.checkout_url,
        "Pending Payment has no checkout_url"
    );

    record_id("payments", payment._id);

    return payment;
}

async function prompt_checkout(items, instruction) {
    console.log("\n========================================================");
    console.log("KASHIER TEST CHECKOUT");
    console.log("========================================================");

    for (const item of items) {
        console.log(`\n${item.label}`);
        console.log(`Payment ID: ${item.payment_id}`);
        console.log(`Merchant Order: ${item.merchant_order_id}`);
        console.log(`Checkout URL: ${item.checkout_url}`);
    }

    console.log(`\n${instruction}`);
    console.log("Complete the checkout in your browser, then return here.");

    const rl = readline.createInterface({
        input: stdin,
        output: stdout
    });

    try {
        await rl.question(
            "Press ENTER after completing the checkout(s)... "
        );
    } finally {
        rl.close();
    }
}

// --------------------------------------------------
// DATABASE PREFLIGHT
// --------------------------------------------------

async function connect_and_validate_database(expected_name) {
    mongoose.set("autoIndex", false);

    await mongoose.connect(
        process.env.MONGO_URL,
        {
            serverSelectionTimeoutMS: 15000
        }
    );

    assert.equal(
        mongoose.connection.name,
        expected_name,
        "Connected MongoDB database does not match E2E_EXPECTED_DB_NAME"
    );

    const hello = await mongoose.connection.db
        .admin()
        .command({ hello: 1 });

    const supports_transactions = Boolean(
        hello.setName || hello.msg === "isdbgrid"
    );

    if (!supports_transactions) {
        throw new Error(
            "This MongoDB server does not identify as a replica set or mongos. EduAI payment webhook uses MongoDB transactions; use MongoDB Atlas or a replica-set deployment."
        );
    }

    User = require("../src/models/user");
    Payment = require("../src/models/payment");
    Subscription = require("../src/models/subscription");
}

// --------------------------------------------------
// MAIN TEST JOURNEY
// --------------------------------------------------

async function main() {
    try {
        const expected_database_name = validate_environment();

        suffix = make_unique_suffix();

        test_password =
            `EduAI-E2E-${crypto.randomBytes(16).toString("hex")}A9!`;

        await connect_and_validate_database(expected_database_name);

        console.log("\n========================================================");
        console.log("EDUAI REAL DATABASE PAYMENT E2E");
        console.log("========================================================");
        console.log(`Database: ${mongoose.connection.name}`);
        console.log(`API: ${base_url}`);
        console.log("Kashier: TEST MODE");
        console.log("Existing records will not be deleted.");
        console.log("A unique set of E2E records will be created.");

        // --------------------------------------------------
        // 0. CHECK API
        // --------------------------------------------------

        const health = await must_request(
            "EduAI health check",
            "GET",
            "/api/health",
            200
        );

        assert_success(health.body);

        // --------------------------------------------------
        // 1. ADMIN LOGIN FROM .ENV
        // --------------------------------------------------

        const admin_jar = create_cookie_jar();

        admin_user = await login(
            process.env.ADMIN_EMAIL,
            process.env.ADMIN_PASSWORD,
            admin_jar,
            "admin"
        );

        if (process.env.E2E_ADMIN_ID) {
            assert.equal(
                admin_user._id,
                process.env.E2E_ADMIN_ID,
                "Logged-in Admin ID does not match E2E_ADMIN_ID"
            );
        }

        await run_critical_test(
            "Admin login from .env and GET /api/users/me",
            async () => {
                const me = await must_request(
                    "Admin profile",
                    "GET",
                    "/api/users/me",
                    200,
                    {
                        jar: admin_jar
                    }
                );

                assert_success(me.body);

                assert.equal(me.body.data.role, "admin");
                assert.equal(me.body.data._id, admin_user._id);
            }
        );

        console.log(`Admin ID verified: ${admin_user._id}`);

        // --------------------------------------------------
        // 2. ADMIN CREATES CLASS AND SUBJECT
        // --------------------------------------------------

        const catalog = await create_class_and_subject(admin_jar);

        class_data = catalog.class_data;
        subject = catalog.subject;

        await run_test(
            "Public catalog returns the new class and subject",
            async () => {
                const response = await must_request(
                    "Public classes",
                    "GET",
                    "/api/classes/get_all_classes?education_stage=preparatory",
                    200
                );

                const found = response.body.data.find(
                    (item) => String(item._id) === String(class_data._id)
                );

                assert.ok(
                    found,
                    "Created class not found in public catalog"
                );

                assert.ok(
                    found.subjects.some(
                        (item) => String(item._id) === String(subject._id)
                    ),
                    "Created subject not found in public catalog"
                );
            }
        );

        // --------------------------------------------------
        // 3. REGISTER TEACHER AND STUDENTS
        // --------------------------------------------------

        const teacher_jar = create_cookie_jar();
        const student_a_jar = create_cookie_jar();
        const student_b_jar = create_cookie_jar();
        const guest_jar = create_cookie_jar();

        teacher = await register_user(
            "teacher",
            `PAYMENT E2E Teacher ${suffix}`,
            `payment-e2e-teacher-${suffix}@example.com`,
            test_password,
            teacher_jar
        );

        student_a = await register_user(
            "student",
            `PAYMENT E2E Student A ${suffix}`,
            `payment-e2e-student-a-${suffix}@example.com`,
            test_password,
            student_a_jar
        );

        student_b = await register_user(
            "student",
            `PAYMENT E2E Student B ${suffix}`,
            `payment-e2e-student-b-${suffix}@example.com`,
            test_password,
            student_b_jar
        );

        // --------------------------------------------------
        // 4. ROLE PERMISSIONS AND TEACHER APPROVAL
        // --------------------------------------------------

        await run_test(
            "Pending teacher cannot create a course",
            async () => {
                await must_request(
                    "Pending teacher course creation",
                    "POST",
                    "/api/courses/create_course",
                    403,
                    {
                        jar: teacher_jar,
                        body: {
                            title: `Forbidden E2E Course ${suffix}`,
                            description: "Must be rejected while teacher is pending",
                            class_id: String(class_data._id),
                            subject_id: String(subject._id),
                            price: 100
                        }
                    }
                );
            }
        );

        await run_test(
            "Student cannot create a class",
            async () => {
                await must_request(
                    "Student create class",
                    "POST",
                    "/api/classes/create_class",
                    403,
                    {
                        jar: student_a_jar,
                        body: {
                            name: `Forbidden E2E Class ${suffix}`,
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
                    "Student approve teacher",
                    "PATCH",
                    `/api/users/approve_teacher/${teacher._id}`,
                    403,
                    {
                        jar: student_a_jar
                    }
                );
            }
        );

        await run_critical_test(
            "Admin approves the test teacher through the real API",
            async () => {
                const approval = await must_request(
                    "Admin approves teacher",
                    "PATCH",
                    `/api/users/approve_teacher/${teacher._id}`,
                    200,
                    {
                        jar: admin_jar
                    }
                );

                assert_success(approval.body);

                assert.equal(
                    approval.body.data.approval_status,
                    "approved"
                );
            }
        );

        // Refresh teacher cookies after approval.
        teacher_jar.clear();

        await login(
            teacher.email,
            test_password,
            teacher_jar,
            "teacher"
        );

        await run_test(
            "Approved teacher profile is approved",
            async () => {
                const response = await must_request(
                    "Teacher profile",
                    "GET",
                    "/api/users/me",
                    200,
                    {
                        jar: teacher_jar
                    }
                );

                assert.equal(
                    response.body.data.approval_status,
                    "approved"
                );
            }
        );

        // Log in students explicitly after registration.
        student_a_jar.clear();

        await login(
            student_a.email,
            test_password,
            student_a_jar,
            "student"
        );

        student_b_jar.clear();

        await login(
            student_b.email,
            test_password,
            student_b_jar,
            "student"
        );

        // --------------------------------------------------
        // 5. CREATE COURSES AND LESSONS
        // --------------------------------------------------

        main_course = await create_course(
            teacher_jar,
            String(class_data._id),
            String(subject._id),
            `PAYMENT E2E Main Course ${suffix}`,
            350
        );

        decline_course = await create_course(
            teacher_jar,
            String(class_data._id),
            String(subject._id),
            `PAYMENT E2E Decline Course ${suffix}`,
            275
        );

        main_lessons = await create_lessons(
            teacher_jar,
            String(main_course._id),
            "Main"
        );

        decline_lessons = await create_lessons(
            teacher_jar,
            String(decline_course._id),
            "Decline"
        );

        await run_test(
            "Teacher can read their own course lessons",
            async () => {
                const response = await must_request(
                    "Teacher course lessons",
                    "GET",
                    `/api/lessons/get_my_course_lessons/${main_course._id}`,
                    200,
                    {
                        jar: teacher_jar
                    }
                );

                assert.equal(response.body.data.length, 2);
            }
        );

        // --------------------------------------------------
        // 6. PLAYBACK PERMISSIONS BEFORE PAYMENT
        // --------------------------------------------------

        await run_test(
            "Guest can watch free preview",
            async () => {
                await must_request(
                    "Guest free preview",
                    "GET",
                    `/api/lessons/get_lesson_playback/${main_lessons.free_lesson._id}`,
                    200,
                    {
                        jar: guest_jar
                    }
                );
            }
        );

        await run_test(
            "Guest cannot watch paid lesson",
            async () => {
                await must_request(
                    "Guest paid lesson",
                    "GET",
                    `/api/lessons/get_lesson_playback/${main_lessons.paid_lesson._id}`,
                    401,
                    {
                        jar: guest_jar
                    }
                );
            }
        );

        await run_test(
            "Student without subscription cannot watch paid lesson",
            async () => {
                await must_request(
                    "Unsubscribed student paid lesson",
                    "GET",
                    `/api/lessons/get_lesson_playback/${main_lessons.paid_lesson._id}`,
                    403,
                    {
                        jar: student_a_jar
                    }
                );
            }
        );

        await run_test(
            "Student can watch free preview before purchasing",
            async () => {
                await must_request(
                    "Student free preview",
                    "GET",
                    `/api/lessons/get_lesson_playback/${main_lessons.free_lesson._id}`,
                    200,
                    {
                        jar: student_a_jar
                    }
                );
            }
        );

        // --------------------------------------------------
        // 7. PAYMENT API SECURITY
        // --------------------------------------------------

        await run_test(
            "Unauthenticated visitor cannot create Payment",
            async () => {
                await must_request(
                    "Guest create payment",
                    "POST",
                    "/api/payments/create_payment",
                    401,
                    {
                        body: {
                            course_id: String(main_course._id)
                        }
                    }
                );
            }
        );

        await run_test(
            "Teacher cannot create student Payment",
            async () => {
                await must_request(
                    "Teacher create payment",
                    "POST",
                    "/api/payments/create_payment",
                    403,
                    {
                        jar: teacher_jar,
                        body: {
                            course_id: String(main_course._id)
                        }
                    }
                );
            }
        );

        await run_test(
            "Student cannot inject their own amount",
            async () => {
                await must_request(
                    "Student amount injection",
                    "POST",
                    "/api/payments/create_payment",
                    400,
                    {
                        jar: student_a_jar,
                        body: {
                            course_id: String(main_course._id),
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
                    "Student status injection",
                    "POST",
                    "/api/payments/create_payment",
                    400,
                    {
                        jar: student_a_jar,
                        body: {
                            course_id: String(main_course._id),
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
        // 8. DOUBLE CLICK AND INDEPENDENT PAYMENTS
        // --------------------------------------------------

        const [
            student_a_attempt_1,
            student_a_attempt_2
        ] = await Promise.all([
            request(
                "POST",
                "/api/payments/create_payment",
                {
                    jar: student_a_jar,
                    body: {
                        course_id: String(main_course._id)
                    },
                    timeout_ms: 45000
                }
            ),
            request(
                "POST",
                "/api/payments/create_payment",
                {
                    jar: student_a_jar,
                    body: {
                        course_id: String(main_course._id)
                    },
                    timeout_ms: 45000
                }
            )
        ]);

        await run_critical_test(
            "Same student double-click results in one pending Payment",
            async () => {
                const allowed_statuses = [200, 201, 409];

                assert.ok(
                    allowed_statuses.includes(student_a_attempt_1.status),
                    `First click returned unexpected HTTP ${student_a_attempt_1.status}`
                );

                assert.ok(
                    allowed_statuses.includes(student_a_attempt_2.status),
                    `Second click returned unexpected HTTP ${student_a_attempt_2.status}`
                );

                const successful_response = [
                    student_a_attempt_1,
                    student_a_attempt_2
                ].find((item) => [200, 201].includes(item.status));

                assert.ok(
                    successful_response,
                    "At least one request must create or reuse a payment session"
                );

                const pending_count = await Payment.countDocuments({
                    student: student_a._id,
                    course: main_course._id,
                    status: "pending"
                });

                assert.equal(
                    pending_count,
                    1,
                    "There must be exactly one pending Payment for Student A"
                );
            }
        );

        student_a_payment = await get_pending_payment_record(
            student_a._id,
            main_course._id
        );

        // Student B creates a separate payment for the same course.
        const student_b_created_payment = await create_payment(
            student_b_jar,
            String(main_course._id)
        );

        record_id("payments", student_b_created_payment._id);

        await run_test(
            "Two different students receive independent Payment records",
            async () => {
                const student_b_count = await Payment.countDocuments({
                    student: student_b._id,
                    course: main_course._id,
                    status: "pending"
                });

                assert.equal(student_b_count, 1);

                const student_b_record = await Payment.findOne({
                    student: student_b._id,
                    course: main_course._id,
                    status: "pending"
                });

                assert.ok(student_b_record);

                assert.notEqual(
                    student_a_payment.merchant_order_id,
                    student_b_record.merchant_order_id,
                    "Different students must receive different merchant order IDs"
                );
            }
        );

        student_b_payment = await Payment.findOne({
            student: student_b._id,
            course: main_course._id,
            status: "pending"
        }).select("+checkout_url");

        assert.ok(student_b_payment?.checkout_url);

        record_id("payments", student_a_payment._id);
        record_id("payments", student_b_payment._id);

        await run_test(
            "A later click reuses the same pending checkout session",
            async () => {
                const reused = await request(
                    "POST",
                    "/api/payments/create_payment",
                    {
                        jar: student_a_jar,
                        body: {
                            course_id: String(main_course._id)
                        }
                    }
                );

                assert.equal(reused.status, 200);
                assert.equal(reused.body?.data?.reused, true);

                assert.equal(
                    reused.body.data.merchant_order_id,
                    student_a_payment.merchant_order_id
                );
            }
        );

        const student_a_payment_view = await read_payment(
            student_a_jar,
            student_a_payment._id
        );

        const student_b_payment_view = await read_payment(
            student_b_jar,
            student_b_payment._id
        );

        assert.equal(student_a_payment_view.amount, main_course.price);
        assert.equal(student_b_payment_view.amount, main_course.price);

        assert.ok(student_a_payment_view.checkout_url);
        assert.ok(student_b_payment_view.checkout_url);

        await run_test(
            "Student cannot read another student's Payment",
            async () => {
                await must_request(
                    "Student B reads Student A payment",
                    "GET",
                    `/api/payments/get_my_payment/${student_a_payment._id}`,
                    404,
                    {
                        jar: student_b_jar
                    }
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
                    {
                        jar: teacher_jar
                    }
                );
            }
        );

        await run_test(
            "Student payment history contains only that student's payments",
            async () => {
                const response = await must_request(
                    "Student A payment history",
                    "GET",
                    "/api/payments/get_my_payments?page=1&limit=50",
                    200,
                    {
                        jar: student_a_jar
                    }
                );

                assert_success(response.body);

                assert.ok(
                    Array.isArray(response.body.data.payments)
                );

                assert.ok(
                    response.body.data.payments.every(
                        (item) => String(item.student) === String(student_a._id)
                    )
                );
            }
        );

        // --------------------------------------------------
        // 9. WEBHOOK NEGATIVE / SIGNATURE TESTS
        // --------------------------------------------------

        await run_test(
            "Malformed webhook is rejected",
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
                const payload = create_webhook_payload(student_a_payment);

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
            "Signed PENDING webhook does not create a Subscription",
            async () => {
                const payload = create_webhook_payload(
                    student_a_payment,
                    {
                        status: "PENDING",
                        transactionId: `E2E-PENDING-${suffix}`,
                        transactionResponseCode: "09"
                    }
                );

                const signature = sign_webhook_data(payload.data);

                await must_request(
                    "Signed pending webhook",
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

                const count = await Subscription.countDocuments({
                    student: student_a._id,
                    course: main_course._id
                });

                assert.equal(count, 0);
            }
        );

        await run_test(
            "Signed webhook for unknown merchant order is acknowledged without processing",
            async () => {
                const payload = create_webhook_payload(
                    student_a_payment,
                    {
                        merchantOrderId: `UNKNOWN-${suffix}`,
                        transactionId: `UNKNOWN-TX-${suffix}`
                    }
                );

                const response = await must_request(
                    "Unknown merchant order",
                    "POST",
                    "/api/payments/kashier_webhook",
                    409,
                    {
                        body: payload,
                        headers: {
                            "x-kashier-signature": sign_webhook_data(payload.data)
                        }
                    }
                );

                assert.equal(response.body, null, "Kashier webhook 409 response must be empty");
            }
        );

        await run_test(
            "SUCCESS with intermediate APPROVED response code is not processed",
            async () => {
                const payload = create_webhook_payload(
                    student_a_payment,
                    {
                        status: "SUCCESS",
                        transactionId: `E2E-INTERMEDIATE-${suffix}`,
                        transactionResponseCode: "APPROVED"
                    }
                );

                await must_request(
                    "Intermediate APPROVED webhook",
                    "POST",
                    "/api/payments/kashier_webhook",
                    409,
                    {
                        body: payload,
                        headers: {
                            "x-kashier-signature": sign_webhook_data(payload.data)
                        }
                    }
                );

                const [stored_payment, subscription_count] = await Promise.all([
                    Payment.findById(student_a_payment._id)
                        .select("status +processed_webhook_events"),
                    Subscription.countDocuments({
                        student: student_a._id,
                        course: main_course._id
                    })
                ]);

                assert.equal(stored_payment.status, "pending");
                assert.equal(subscription_count, 0);
                assert.equal(
                    stored_payment.processed_webhook_events.includes(
                        `E2E-INTERMEDIATE-${suffix}:SUCCESS`
                    ),
                    false
                );
            }
        );

        await run_test(
            "Signed webhook with tampered amount is rejected",
            async () => {
                const payload = create_webhook_payload(
                    student_a_payment,
                    {
                        amount: student_a_payment.amount + 1
                    }
                );

                await must_request(
                    "Webhook amount mismatch",
                    "POST",
                    "/api/payments/kashier_webhook",
                    409,
                    {
                        body: payload,
                        headers: {
                            "x-kashier-signature": sign_webhook_data(payload.data)
                        }
                    }
                );
            }
        );

        await run_test(
            "Non-pay webhook with an invalid signature is rejected",
            async () => {
                const payload = create_webhook_payload(student_a_payment);

                payload.event = "refund";

                await must_request(
                    "Unsigned refund event",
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
            "A validly signed non-pay webhook is acknowledged without changing Payment",
            async () => {
                const payload = create_webhook_payload(student_a_payment);

                payload.event = "refund";

                await must_request(
                    "Signed refund event",
                    "POST",
                    "/api/payments/kashier_webhook",
                    200,
                    {
                        body: payload,
                        headers: {
                            "x-kashier-signature": sign_webhook_data(payload.data)
                        }
                    }
                );

                const stored_payment = await Payment.findById(
                    student_a_payment._id
                );

                assert.equal(stored_payment.status, "pending");

                const subscription_count = await Subscription.countDocuments({
                    student: student_a._id,
                    course: main_course._id
                });

                assert.equal(subscription_count, 0);
            }
        );

        // --------------------------------------------------
        // 10. REAL KASHIER TEST CHECKOUTS
        // --------------------------------------------------

        console.log(
            `Webhook wait timeout: ${Number(process.env.E2E_PAYMENT_WEBHOOK_TIMEOUT_MS) / 1000} seconds`
        );

        await prompt_checkout(
            [
                {
                    label: "STUDENT A — Approved test payment",
                    payment_id: String(student_a_payment._id),
                    merchant_order_id: student_a_payment.merchant_order_id,
                    checkout_url: student_a_payment.checkout_url
                }
            ],
            "Use only the official Kashier TEST card from its documentation. Complete this one checkout only. Student B is intentionally left unpaid to test that pending payments do not unlock course lessons."
        );

        await run_critical_test(
            "Student A payment becomes succeeded after real Kashier webhook",
            async () => {
                const result = await wait_for_payment_status(
                    student_a_jar,
                    String(student_a_payment._id),
                    ["succeeded"]
                );

                assert.equal(result.status, "succeeded");

                const stored_payment = await Payment.findById(
                    student_a_payment._id
                ).select("+processed_webhook_events");

                assert.ok(
                    stored_payment?.provider_transaction_id,
                    "Kashier transaction ID was not stored"
                );

                assert.ok(
                    stored_payment.processed_webhook_events.includes(
                        `${stored_payment.provider_transaction_id}:SUCCESS`
                    ),
                    "The successful Kashier webhook was not recorded in MongoDB"
                );

                console.log("[E2E] Verified real webhook record:", {
                    payment_id: String(stored_payment._id),
                    transaction_id: stored_payment.provider_transaction_id,
                    payment_status: stored_payment.status,
                    webhook_recorded: true
                });
            }
        );

        // --------------------------------------------------
        // 11. SUBSCRIPTIONS AND PAID ACCESS
        // --------------------------------------------------

        await run_critical_test(
            "Student A successful Payment creates exactly one Subscription while Student B remains unsubscribed",
            async () => {
                const [subscription_a, subscription_b_count, stored_payment_b] = await Promise.all([
                    Subscription.findOne({
                        student: student_a._id,
                        course: main_course._id,
                        payment: student_a_payment._id,
                        status: "active"
                    }),
                    Subscription.countDocuments({
                        student: student_b._id,
                        course: main_course._id,
                        status: "active"
                    }),
                    Payment.findById(student_b_payment._id).select("status")
                ]);

                assert.ok(subscription_a, "Student A active Subscription was not created");
                assert.equal(subscription_b_count, 0);
                assert.equal(stored_payment_b?.status, "pending");

                const student_a_subscription_count = await Subscription.countDocuments({
                    student: student_a._id,
                    course: main_course._id,
                    status: "active"
                });

                assert.equal(student_a_subscription_count, 1);
                record_id("subscriptions", subscription_a._id);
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
                    {
                        jar: student_a_jar
                    }
                );
            }
        );

        await run_test(
            "Student B pending Payment does not unlock the paid lesson",
            async () => {
                await must_request(
                    "Student B paid lesson playback without Subscription",
                    "GET",
                    `/api/lessons/get_lesson_playback/${main_lessons.paid_lesson._id}`,
                    403,
                    {
                        jar: student_b_jar
                    }
                );

                const student_b_subscription_count = await Subscription.countDocuments({
                    student: student_b._id,
                    course: main_course._id
                });

                assert.equal(student_b_subscription_count, 0);
            }
        );

        await run_test(
            "Student with active Subscription cannot buy the same course again",
            async () => {
                await must_request(
                    "Repurchase after active subscription",
                    "POST",
                    "/api/payments/create_payment",
                    409,
                    {
                        jar: student_a_jar,
                        body: {
                            course_id: String(main_course._id)
                        }
                    }
                );
            }
        );

        // --------------------------------------------------
        // 12. REPLAY SUCCESS WEBHOOK
        // --------------------------------------------------

        await run_test(
            "Replaying a successful webhook does not create a duplicate Subscription",
            async () => {
                const stored_payment = await Payment.findById(
                    student_a_payment._id
                ).select("+processed_webhook_events");

                assert.ok(stored_payment?.provider_transaction_id);

                const expected_event =
                    `${stored_payment.provider_transaction_id}:SUCCESS`;

                assert.ok(
                    stored_payment.processed_webhook_events.includes(expected_event),
                    "Successful event was not recorded for idempotency"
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

                await must_request(
                    "Replay successful webhook",
                    "POST",
                    "/api/payments/kashier_webhook",
                    409,
                    {
                        body: payload,
                        headers: {
                            "x-kashier-signature": sign_webhook_data(payload.data)
                        }
                    }
                );

                const subscription_count = await Subscription.countDocuments({
                    student: student_a._id,
                    course: main_course._id
                });

                assert.equal(subscription_count, 1);
            }
        );

        // --------------------------------------------------
        // 13. DECLINED PAYMENT FLOW
        // --------------------------------------------------

        const declined_payment_data = await create_payment(
            student_a_jar,
            String(decline_course._id)
        );

        record_id("payments", declined_payment_data._id);

        const declined_payment = await Payment.findById(
            declined_payment_data._id
        ).select("+checkout_url");

        assert.ok(declined_payment?.checkout_url);

        await prompt_checkout(
            [
                {
                    label: "STUDENT A — Declined payment scenario",
                    payment_id: String(declined_payment._id),
                    merchant_order_id: declined_payment.merchant_order_id,
                    checkout_url: declined_payment.checkout_url
                }
            ],
            "Use only the official Kashier TEST decline-card scenario. Do not use a real bank card."
        );

        await run_critical_test(
            "Declined payment becomes failed and does not create Subscription",
            async () => {
                const result = await wait_for_payment_status(
                    student_a_jar,
                    String(declined_payment._id),
                    ["failed", "expired"]
                );

                assert.ok(
                    ["failed", "expired"].includes(result.status)
                );

                const count = await Subscription.countDocuments({
                    student: student_a._id,
                    course: decline_course._id
                });

                assert.equal(count, 0);
            }
        );

        await run_test(
            "Declined payment does not unlock paid lessons",
            async () => {
                await must_request(
                    "Declined course paid lesson playback",
                    "GET",
                    `/api/lessons/get_lesson_playback/${decline_lessons.paid_lesson._id}`,
                    403,
                    {
                        jar: student_a_jar
                    }
                );
            }
        );

        await run_test(
            "Student can create a new payment attempt after confirmed failure",
            async () => {
                const retry = await create_payment(
                    student_a_jar,
                    String(decline_course._id)
                );

                record_id("payments", retry._id);

                assert.notEqual(
                    retry.merchant_order_id,
                    declined_payment.merchant_order_id
                );

                console.log(
                    `Retry payment created (left pending and preserved): ${retry._id}`
                );
            }
        );

        // --------------------------------------------------
        // 14. KNOWN LIMITATIONS
        // --------------------------------------------------

        console.log("\nKNOWN LIMITATIONS");
        console.log("-----------------");

        skipped += 1;

        console.log(
            "\x1b[33mSKIP\x1b[0m UNKNOWN / reconciliation_required: this status and order reconciliation are not implemented in the current Payment model/service."
        );

        skipped += 1;

        console.log(
            "\x1b[33mSKIP\x1b[0m Refund / chargeback: refund workflow is outside the current project implementation."
        );

        console.log(
            "\nPayment E2E flow reached all supported scenarios."
        );

    } catch (error) {
        if (!error.is_recorded_test_failure) {
            failed += 1;

            failures.push({
                name: "FATAL",
                message: error.message
            });
        }

        console.error(
            error.is_recorded_test_failure
                ? "\n[E2E STOPPED AFTER CRITICAL TEST FAILURE]"
                : "\n[FATAL E2E ERROR]",
            error.message
        );

        process.exitCode = 1;

    } finally {
        print_created_records();

        console.log("\n========================================================");
        console.log("EDUAI REAL DATABASE PAYMENT E2E RESULTS");
        console.log("========================================================");
        console.log(`Passed:  ${passed}`);
        console.log(`Failed:  ${failed}`);
        console.log(`Skipped / known gaps: ${skipped}`);
        console.log(`Total:   ${passed + failed + skipped}`);

        if (failures.length) {
            console.log("\nFAILURES");

            for (const item of failures) {
                console.log(`- ${item.name}: ${item.message}`);
            }
        }

        console.log("========================================================\n");

        if (mongoose.connection.readyState !== 0) {
            await mongoose.disconnect();
        }

        if (failed > 0) {
            process.exitCode = 1;
        }
    }
}

main();

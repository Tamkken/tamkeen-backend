
require("dotenv").config();

const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const bcrypt = require("bcrypt");
const mongoose = require("mongoose");

const User = require("../src/models/user");
const Class = require("../src/models/class");

const access_cookie_name = "eduai_token";
const refresh_cookie_name = "eduai_refresh_token";

const cookie_paths = {
    [access_cookie_name]: "/api",
    [refresh_cookie_name]: "/api/users/refresh"
};

const created_user_ids = [];
const created_class_ids = [];

let server;
let base_url;
let passed = 0;
let failed = 0;

function create_cookie_jar() {
    return new Map();
}

function save_response_cookies(response, jar) {
    let cookie_headers = [];

    if (typeof response.headers.getSetCookie === "function") {
        cookie_headers = response.headers.getSetCookie();
    } else {
        const cookie_header = response.headers.get("set-cookie");

        if (cookie_header) {
            cookie_headers = cookie_header.split(
                /,\s*(?=eduai_token=|eduai_refresh_token=)/
            );
        }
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

async function send_request(method, path, options = {}) {
    const jar = options.jar || create_cookie_jar();
    const headers = {};

    const request_path = path.split("?")[0];
    const cookie_header = create_cookie_header(jar, request_path);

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

    const response = await fetch(`${base_url}${path}`, request_options);

    save_response_cookies(response, jar);

    const response_text = await response.text();

    let response_body = null;

    if (response_text) {
        try {
            response_body = JSON.parse(response_text);
        } catch (error) {
            response_body = response_text;
        }
    }

    return {
        status: response.status,
        body: response_body,
        jar
    };
}

async function run_test(test_name, test_function) {
    try {
        const result = await test_function();

        passed += 1;

        console.log(
            `\x1b[32mPASS\x1b[0m ${test_name}`
        );

        return {
            success: true,
            result
        };
    } catch (error) {
        failed += 1;

        console.log(
            `\x1b[31mFAIL\x1b[0m ${test_name}`
        );

        console.log(`     ${error.message}`);

        return {
            success: false,
            result: null
        };
    }
}

async function test_request(
    test_name,
    method,
    path,
    expected_status,
    options = {}
) {
    return await run_test(test_name, async () => {
        const response = await send_request(method, path, options);

        assert.equal(
            response.status,
            expected_status,
            `Expected ${expected_status}, received ${response.status}. Response: ${JSON.stringify(response.body)}`
        );

        if (options.verify) {
            options.verify(response.body);
        }

        return response;
    });
}

function assert_successful_data(body) {
    assert.equal(body?.success, true, "Response success must be true");
    assert.ok(body.data !== undefined, "Response data is missing");
}

async function create_test_users() {
    const suffix = `${Date.now()}-${crypto.randomBytes(4).toString("hex")}`;
    const password = "Catalog-Test-Password123";

    const password_hash = await bcrypt.hash(password, 12);

    const users = await User.create([
        {
            name: "Catalog Test Admin",
            email: `catalog-admin-${suffix}@example.test`,
            password_hash,
            role: "admin",
            account_status: "active",
            approval_status: "not_required",
            token_version: 0
        },
        {
            name: "Catalog Test Student",
            email: `catalog-student-${suffix}@example.test`,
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
        student: users[1],
        password,
        suffix
    };
}

async function main() {
    try {
        assert.ok(process.env.MONGO_URL, "MONGO_URL is missing");
        assert.ok(process.env.JWT_SECRET, "JWT_SECRET is missing");

        assert.ok(
            Buffer.byteLength(process.env.JWT_SECRET, "utf8") >= 32,
            "JWT_SECRET must contain at least 32 bytes"
        );

        assert.notEqual(
            process.env.NODE_ENV,
            "production",
            "Do not run Catalog tests in production"
        );

        await mongoose.connect(process.env.MONGO_URL);

        // Ensure database indexes are ready before running duplicate tests.
        await User.init();
        await Class.init();

        console.log("Connected to MongoDB");

        let app;

        try {
            app = require("../src/app");
        } catch (error) {
            if (
                error.code === "MODULE_NOT_FOUND" &&
                error.message.includes("user_session")
            ) {
                throw new Error(
                    "The application still imports user_session. Fix the authentication files before running Catalog tests."
                );
            }

            throw error;
        }

        const test_users = await create_test_users();

        server = await new Promise((resolve, reject) => {
            const current_server = app.listen(
                0,
                "127.0.0.1",
                () => resolve(current_server)
            );

            current_server.on("error", reject);
        });

        base_url = `http://127.0.0.1:${server.address().port}`;

        console.log("Temporary test users created");
        console.log("Temporary API server started\n");

        const admin_jar = create_cookie_jar();
        const student_jar = create_cookie_jar();
        const no_auth_jar = create_cookie_jar();

        // --------------------------------------------------
        // 1. LOGIN TESTS
        // --------------------------------------------------

        const admin_login = await test_request(
            "Temporary admin can login",
            "POST",
            "/api/users/login",
            200,
            {
                jar: admin_jar,
                body: {
                    email: test_users.admin.email,
                    password: test_users.password
                },
                verify: (body) => {
                    assert_successful_data(body);
                    assert.equal(body.data.role, "admin");
                }
            }
        );

        if (!admin_login.success) {
            throw new Error("Admin login failed. Catalog tests cannot continue.");
        }

        assert.ok(
            admin_jar.has(access_cookie_name),
            "Admin access cookie was not created"
        );

        const student_login = await test_request(
            "Temporary student can login",
            "POST",
            "/api/users/login",
            200,
            {
                jar: student_jar,
                body: {
                    email: test_users.student.email,
                    password: test_users.password
                }
            }
        );

        if (!student_login.success) {
            throw new Error("Student login failed. Permission tests cannot continue.");
        }

        assert.ok(
            student_jar.has(access_cookie_name),
            "Student access cookie was not created"
        );

        console.log("");

        // --------------------------------------------------
        // 2. PUBLIC GET TESTS
        // --------------------------------------------------

        await test_request(
            "Public can get all active classes without login",
            "GET",
            "/api/classes/get_all_classes",
            200,
            {
                jar: no_auth_jar,
                verify: (body) => {
                    assert_successful_data(body);
                    assert.ok(Array.isArray(body.data));
                }
            }
        );

        await test_request(
            "Public can filter classes by education stage",
            "GET",
            "/api/classes/get_all_classes?education_stage=primary",
            200,
            {
                verify: (body) => {
                    assert_successful_data(body);

                    assert.ok(
                        body.data.every(
                            (class_data) =>
                                class_data.education_stage === "primary"
                        )
                    );
                }
            }
        );

        await test_request(
            "Public list rejects invalid education stage",
            "GET",
            "/api/classes/get_all_classes?education_stage=university",
            400
        );

        await test_request(
            "Public list rejects unsupported query parameters",
            "GET",
            "/api/classes/get_all_classes?is_active=false",
            400
        );

        await test_request(
            "Public get class rejects invalid ID",
            "GET",
            "/api/classes/get_class/invalid-id",
            400
        );

        await test_request(
            "Public get class returns 404 for unknown ID",
            "GET",
            `/api/classes/get_class/${new mongoose.Types.ObjectId()}`,
            404
        );

        // --------------------------------------------------
        // 3. AUTHORIZATION TESTS
        // --------------------------------------------------

        await test_request(
            "Unauthenticated user cannot access admin class list",
            "GET",
            "/api/classes/admin/get_all_classes",
            401,
            {
                jar: no_auth_jar
            }
        );

        await test_request(
            "Unauthenticated user cannot create a class",
            "POST",
            "/api/classes/create_class",
            401,
            {
                jar: no_auth_jar,
                body: {
                    name: "Unauthorized Class",
                    education_stage: "primary"
                }
            }
        );

        await test_request(
            "Student cannot access admin class list",
            "GET",
            "/api/classes/admin/get_all_classes",
            403,
            {
                jar: student_jar
            }
        );

        await test_request(
            "Student cannot create a class",
            "POST",
            "/api/classes/create_class",
            403,
            {
                jar: student_jar,
                body: {
                    name: "Student Class",
                    education_stage: "primary"
                }
            }
        );

        // --------------------------------------------------
        // 4. ADMIN GET TESTS
        // --------------------------------------------------

        await test_request(
            "Admin can get all classes including inactive classes",
            "GET",
            "/api/classes/admin/get_all_classes",
            200,
            {
                jar: admin_jar,
                verify: (body) => {
                    assert_successful_data(body);
                    assert.ok(Array.isArray(body.data));
                }
            }
        );

        await test_request(
            "Admin can filter classes by education stage",
            "GET",
            "/api/classes/admin/get_all_classes?education_stage=primary",
            200,
            {
                jar: admin_jar,
                verify: (body) => {
                    assert.ok(
                        body.data.every(
                            (class_data) =>
                                class_data.education_stage === "primary"
                        )
                    );
                }
            }
        );

        await test_request(
            "Admin can filter classes by active status",
            "GET",
            "/api/classes/admin/get_all_classes?is_active=true",
            200,
            {
                jar: admin_jar,
                verify: (body) => {
                    assert.ok(
                        body.data.every(
                            (class_data) => class_data.is_active === true
                        )
                    );
                }
            }
        );

        await test_request(
            "Admin class list rejects invalid active filter",
            "GET",
            "/api/classes/admin/get_all_classes?is_active=yes",
            400,
            {
                jar: admin_jar
            }
        );

        await test_request(
            "Student cannot create an admin-only class",
            "POST",
            "/api/classes/create_class",
            403,
            {
                jar: student_jar,
                body: {
                    name: "Another Student Class",
                    education_stage: "primary"
                }
            }
        );

        console.log("");

        // --------------------------------------------------
        // 5. CREATE CLASS TESTS
        // --------------------------------------------------

        const class_name = `Catalog Test Class ${test_users.suffix}`;
        const second_class_name = `Catalog Second Class ${test_users.suffix}`;
        const updated_class_name = `Catalog Updated Class ${test_users.suffix}`;

        const create_class_result = await test_request(
            "Admin can create a class with subjects",
            "POST",
            "/api/classes/create_class",
            201,
            {
                jar: admin_jar,
                body: {
                    name: class_name,
                    education_stage: "primary",
                    subjects: [
                        { name: "Arabic" },
                        { name: "Mathematics" }
                    ]
                },
                verify: (body) => {
                    assert_successful_data(body);
                    assert.ok(body.data._id);
                    assert.equal(body.data.subjects.length, 2);
                    assert.ok(body.data.subjects[0]._id);
                    assert.ok(body.data.subjects[1]._id);
                }
            }
        );

        if (!create_class_result.success) {
            throw new Error("Could not create the main test class. Dependent tests stopped.");
        }

        const class_a = create_class_result.result.body.data;
        const class_id = class_a._id;

        created_class_ids.push(class_id);

        const first_subject_id = class_a.subjects[0]._id;
        const second_subject_id = class_a.subjects[1]._id;

        await test_request(
            "Duplicate class in the same stage is rejected",
            "POST",
            "/api/classes/create_class",
            409,
            {
                jar: admin_jar,
                body: {
                    name: class_name,
                    education_stage: "primary",
                    subjects: []
                }
            }
        );

        await test_request(
            "Create class rejects unsupported fields",
            "POST",
            "/api/classes/create_class",
            400,
            {
                jar: admin_jar,
                body: {
                    name: `Invalid Class ${test_users.suffix}`,
                    education_stage: "primary",
                    is_active: false
                }
            }
        );

        await test_request(
            "Create class rejects invalid education stage",
            "POST",
            "/api/classes/create_class",
            400,
            {
                jar: admin_jar,
                body: {
                    name: `Invalid Stage ${test_users.suffix}`,
                    education_stage: "university"
                }
            }
        );

        await test_request(
            "Create class rejects more than 20 subjects",
            "POST",
            "/api/classes/create_class",
            400,
            {
                jar: admin_jar,
                body: {
                    name: `Too Many Subjects ${test_users.suffix}`,
                    education_stage: "primary",
                    subjects: Array.from(
                        { length: 21 },
                        (_, index) => ({
                            name: `Subject ${index + 1}`
                        })
                    )
                }
            }
        );

        await test_request(
            "Create class rejects duplicate subject names",
            "POST",
            "/api/classes/create_class",
            400,
            {
                jar: admin_jar,
                body: {
                    name: `Duplicate Subjects ${test_users.suffix}`,
                    education_stage: "primary",
                    subjects: [
                        { name: "Mathematics" },
                        { name: "mathematics" }
                    ]
                }
            }
        );

        // Create a second class to test duplicate names and subject ownership.
        const second_class_result = await test_request(
            "Admin can create another class",
            "POST",
            "/api/classes/create_class",
            201,
            {
                jar: admin_jar,
                body: {
                    name: second_class_name,
                    education_stage: "primary",
                    subjects: [
                        { name: "History" }
                    ]
                }
            }
        );

        if (!second_class_result.success) {
            throw new Error("Could not create the second test class. Dependent tests stopped.");
        }

        const class_b = second_class_result.result.body.data;
        const second_class_id = class_b._id;

        created_class_ids.push(second_class_id);

        const other_class_subject_id = class_b.subjects[0]._id;

        console.log("");

        // --------------------------------------------------
        // 6. GET CLASS TESTS
        // --------------------------------------------------

        await test_request(
            "Public can get a specific active class",
            "GET",
            `/api/classes/get_class/${class_id}`,
            200,
            {
                verify: (body) => {
                    assert_successful_data(body);
                    assert.equal(body.data._id, class_id);
                }
            }
        );

        await test_request(
            "Public class details contain active subjects",
            "GET",
            `/api/classes/get_class/${class_id}`,
            200,
            {
                verify: (body) => {
                    assert.ok(body.data.subjects.length === 2);
                    assert.ok(body.data.subjects.every((subject) => subject.is_active));
                }
            }
        );

        await test_request(
            "Public class list includes the newly created class",
            "GET",
            "/api/classes/get_all_classes?education_stage=primary",
            200,
            {
                verify: (body) => {
                    const found = body.data.some(
                        (class_data) => class_data._id === class_id
                    );

                    assert.equal(found, true);
                }
            }
        );

        // --------------------------------------------------
        // 7. UPDATE CLASS TESTS
        // --------------------------------------------------

        await test_request(
            "Admin can update class name",
            "PATCH",
            `/api/classes/update_class/${class_id}`,
            200,
            {
                jar: admin_jar,
                body: {
                    name: updated_class_name
                },
                verify: (body) => {
                    assert.equal(body.data.name, updated_class_name);
                }
            }
        );

        await test_request(
            "Admin can update education stage",
            "PATCH",
            `/api/classes/update_class/${class_id}`,
            200,
            {
                jar: admin_jar,
                body: {
                    education_stage: "preparatory"
                },
                verify: (body) => {
                    assert.equal(body.data.education_stage, "preparatory");
                }
            }
        );

        await test_request(
            "Admin can change education stage back",
            "PATCH",
            `/api/classes/update_class/${class_id}`,
            200,
            {
                jar: admin_jar,
                body: {
                    education_stage: "primary"
                },
                verify: (body) => {
                    assert.equal(body.data.education_stage, "primary");
                }
            }
        );

        await test_request(
            "Update class rejects duplicate name in the same stage",
            "PATCH",
            `/api/classes/update_class/${class_id}`,
            409,
            {
                jar: admin_jar,
                body: {
                    name: second_class_name
                }
            }
        );

        await test_request(
            "Update class rejects empty body",
            "PATCH",
            `/api/classes/update_class/${class_id}`,
            400,
            {
                jar: admin_jar,
                body: {}
            }
        );

        await test_request(
            "Update class rejects invalid education stage",
            "PATCH",
            `/api/classes/update_class/${class_id}`,
            400,
            {
                jar: admin_jar,
                body: {
                    education_stage: "university"
                }
            }
        );

        await test_request(
            "Update class rejects unsupported fields",
            "PATCH",
            `/api/classes/update_class/${class_id}`,
            400,
            {
                jar: admin_jar,
                body: {
                    role: "admin"
                }
            }
        );

        await test_request(
            "Student cannot update class",
            "PATCH",
            `/api/classes/update_class/${class_id}`,
            403,
            {
                jar: student_jar,
                body: {
                    name: "Student Changed This"
                }
            }
        );

        await test_request(
            "Update class rejects invalid ID",
            "PATCH",
            "/api/classes/update_class/not-an-id",
            400,
            {
                jar: admin_jar,
                body: {
                    name: "Invalid ID"
                }
            }
        );

        await test_request(
            "Update class returns 404 for unknown ID",
            "PATCH",
            `/api/classes/update_class/${new mongoose.Types.ObjectId()}`,
            404,
            {
                jar: admin_jar,
                body: {
                    name: "Unknown Class"
                }
            }
        );

        console.log("");

        // --------------------------------------------------
        // 8. ADD SUBJECT TESTS
        // --------------------------------------------------

        const add_subject_result = await test_request(
            "Admin can add subject to class",
            "POST",
            `/api/classes/add_subject/${class_id}`,
            201,
            {
                jar: admin_jar,
                body: {
                    name: "Science"
                },
                verify: (body) => {
                    assert_successful_data(body);

                    assert.ok(
                        body.data.subjects.some(
                            (subject) => subject.name === "Science"
                        )
                    );
                }
            }
        );

        if (!add_subject_result.success) {
            throw new Error("Could not add the test subject. Dependent tests stopped.");
        }

        const added_subject = add_subject_result.result.body.data.subjects.find(
            (subject) => subject.name === "Science"
        );

        const added_subject_id = added_subject._id;

        await test_request(
            "Adding duplicate subject is rejected",
            "POST",
            `/api/classes/add_subject/${class_id}`,
            409,
            {
                jar: admin_jar,
                body: {
                    name: "science"
                }
            }
        );

        await test_request(
            "Add subject rejects unsupported fields",
            "POST",
            `/api/classes/add_subject/${class_id}`,
            400,
            {
                jar: admin_jar,
                body: {
                    name: "Physics",
                    is_active: false
                }
            }
        );

        await test_request(
            "Student cannot add a subject",
            "POST",
            `/api/classes/add_subject/${class_id}`,
            403,
            {
                jar: student_jar,
                body: {
                    name: "Student Subject"
                }
            }
        );

        await test_request(
            "Add subject returns 404 for unknown class",
            "POST",
            `/api/classes/add_subject/${new mongoose.Types.ObjectId()}`,
            404,
            {
                jar: admin_jar,
                body: {
                    name: "Unknown Class Subject"
                }
            }
        );

        // --------------------------------------------------
        // 9. UPDATE SUBJECT TESTS
        // --------------------------------------------------

        await test_request(
            "Admin can update subject name",
            "PATCH",
            `/api/classes/update_subject/${class_id}/${added_subject_id}`,
            200,
            {
                jar: admin_jar,
                body: {
                    name: "Social Studies"
                },
                verify: (body) => {
                    const subject = body.data.subjects.find(
                        (item) => item._id === added_subject_id
                    );

                    assert.ok(subject);
                    assert.equal(subject.name, "Social Studies");
                }
            }
        );

        await test_request(
            "Update subject rejects duplicate name",
            "PATCH",
            `/api/classes/update_subject/${class_id}/${added_subject_id}`,
            409,
            {
                jar: admin_jar,
                body: {
                    name: "Mathematics"
                }
            }
        );

        await test_request(
            "Update subject rejects invalid name",
            "PATCH",
            `/api/classes/update_subject/${class_id}/${added_subject_id}`,
            400,
            {
                jar: admin_jar,
                body: {
                    name: " "
                }
            }
        );

        await test_request(
            "Update subject rejects unsupported fields",
            "PATCH",
            `/api/classes/update_subject/${class_id}/${added_subject_id}`,
            400,
            {
                jar: admin_jar,
                body: {
                    name: "New Name",
                    is_active: false
                }
            }
        );

        await test_request(
            "Subject cannot be updated through another class",
            "PATCH",
            `/api/classes/update_subject/${class_id}/${other_class_subject_id}`,
            404,
            {
                jar: admin_jar,
                body: {
                    name: "Wrong Parent"
                }
            }
        );

        await test_request(
            "Update subject rejects invalid subject ID",
            "PATCH",
            `/api/classes/update_subject/${class_id}/invalid-id`,
            400,
            {
                jar: admin_jar,
                body: {
                    name: "Invalid Subject"
                }
            }
        );

        await test_request(
            "Update subject returns 404 for unknown subject",
            "PATCH",
            `/api/classes/update_subject/${class_id}/${new mongoose.Types.ObjectId()}`,
            404,
            {
                jar: admin_jar,
                body: {
                    name: "Unknown Subject"
                }
            }
        );

        // --------------------------------------------------
        // 10. DEACTIVATE SUBJECT TESTS
        // --------------------------------------------------

        await test_request(
            "Admin can deactivate a subject",
            "PATCH",
            `/api/classes/deactivate_subject/${class_id}/${added_subject_id}`,
            200,
            {
                jar: admin_jar,
                verify: (body) => {
                    const subject = body.data.subjects.find(
                        (item) => item._id === added_subject_id
                    );

                    assert.ok(subject);
                    assert.equal(subject.is_active, false);
                }
            }
        );

        await test_request(
            "Public class details hide inactive subject",
            "GET",
            `/api/classes/get_class/${class_id}`,
            200,
            {
                verify: (body) => {
                    assert.equal(
                        body.data.subjects.some(
                            (subject) => subject._id === added_subject_id
                        ),
                        false
                    );
                }
            }
        );

        await test_request(
            "Admin can still see inactive subject",
            "GET",
            "/api/classes/admin/get_all_classes",
            200,
            {
                jar: admin_jar,
                verify: (body) => {
                    const found_class = body.data.find(
                        (item) => item._id === class_id
                    );

                    assert.ok(found_class);

                    const found_subject = found_class.subjects.find(
                        (item) => item._id === added_subject_id
                    );

                    assert.ok(found_subject);
                    assert.equal(found_subject.is_active, false);
                }
            }
        );

        await test_request(
            "Cannot deactivate the same subject twice",
            "PATCH",
            `/api/classes/deactivate_subject/${class_id}/${added_subject_id}`,
            409,
            {
                jar: admin_jar
            }
        );

        // --------------------------------------------------
        // 11. ACTIVATE SUBJECT TESTS
        // --------------------------------------------------

        await test_request(
            "Admin can reactivate a subject",
            "PATCH",
            `/api/classes/activate_subject/${class_id}/${added_subject_id}`,
            200,
            {
                jar: admin_jar,
                verify: (body) => {
                    const subject = body.data.subjects.find(
                        (item) => item._id === added_subject_id
                    );

                    assert.ok(subject);
                    assert.equal(subject.is_active, true);
                }
            }
        );

        await test_request(
            "Cannot activate the same subject twice",
            "PATCH",
            `/api/classes/activate_subject/${class_id}/${added_subject_id}`,
            409,
            {
                jar: admin_jar
            }
        );

        await test_request(
            "Student cannot deactivate a subject",
            "PATCH",
            `/api/classes/deactivate_subject/${class_id}/${added_subject_id}`,
            403,
            {
                jar: student_jar
            }
        );

        console.log("");

        // --------------------------------------------------
        // 12. SUBJECT LIMIT TESTS
        // --------------------------------------------------

        const maximum_subjects = Array.from(
            { length: 20 },
            (_, index) => ({
                name: `Catalog Subject ${String(index + 1).padStart(2, "0")}`
            })
        );

        const limit_class_result = await test_request(
            "Admin can create a class with 20 subjects",
            "POST",
            "/api/classes/create_class",
            201,
            {
                jar: admin_jar,
                body: {
                    name: `Catalog Limit Test ${test_users.suffix}`,
                    education_stage: "secondary",
                    subjects: maximum_subjects
                },
                verify: (body) => {
                    assert.equal(body.data.subjects.length, 20);
                }
            }
        );

        if (!limit_class_result.success) {
            throw new Error("Could not create 20-subject test class.");
        }

        const limit_class = limit_class_result.result.body.data;

        created_class_ids.push(limit_class._id);

        await test_request(
            "Adding the 21st subject is rejected",
            "POST",
            `/api/classes/add_subject/${limit_class._id}`,
            409,
            {
                jar: admin_jar,
                body: {
                    name: "Twenty First Subject"
                }
            }
        );

        await test_request(
            "Rejected 21st subject was not saved",
            "GET",
            "/api/classes/admin/get_all_classes",
            200,
            {
                jar: admin_jar,
                verify: (body) => {
                    const found_class = body.data.find(
                        (item) => item._id === limit_class._id
                    );

                    assert.ok(found_class);
                    assert.equal(found_class.subjects.length, 20);
                }
            }
        );

        console.log("");

        // --------------------------------------------------
        // 13. DEACTIVATE CLASS TESTS
        // --------------------------------------------------

        await test_request(
            "Admin can deactivate a class",
            "PATCH",
            `/api/classes/deactivate_class/${class_id}`,
            200,
            {
                jar: admin_jar,
                verify: (body) => {
                    assert.equal(body.data.is_active, false);
                }
            }
        );

        await test_request(
            "Public cannot get a deactivated class",
            "GET",
            `/api/classes/get_class/${class_id}`,
            404
        );

        await test_request(
            "Public class list hides deactivated class",
            "GET",
            "/api/classes/get_all_classes?education_stage=primary",
            200,
            {
                verify: (body) => {
                    assert.equal(
                        body.data.some((item) => item._id === class_id),
                        false
                    );
                }
            }
        );

        await test_request(
            "Admin can see deactivated class",
            "GET",
            "/api/classes/admin/get_all_classes?is_active=false",
            200,
            {
                jar: admin_jar,
                verify: (body) => {
                    const found_class = body.data.find(
                        (item) => item._id === class_id
                    );

                    assert.ok(found_class);
                    assert.equal(found_class.is_active, false);
                }
            }
        );

        await test_request(
            "Cannot deactivate the same class twice",
            "PATCH",
            `/api/classes/deactivate_class/${class_id}`,
            409,
            {
                jar: admin_jar
            }
        );

        await test_request(
            "Student cannot deactivate a class",
            "PATCH",
            `/api/classes/deactivate_class/${second_class_id}`,
            403,
            {
                jar: student_jar
            }
        );

        // --------------------------------------------------
        // 14. ACTIVATE CLASS TESTS
        // --------------------------------------------------

        await test_request(
            "Admin can reactivate a class",
            "PATCH",
            `/api/classes/activate_class/${class_id}`,
            200,
            {
                jar: admin_jar,
                verify: (body) => {
                    assert.equal(body.data.is_active, true);
                }
            }
        );

        await test_request(
            "Cannot activate the same class twice",
            "PATCH",
            `/api/classes/activate_class/${class_id}`,
            409,
            {
                jar: admin_jar
            }
        );

        await test_request(
            "Reactivated class appears in public list",
            "GET",
            "/api/classes/get_all_classes?education_stage=primary",
            200,
            {
                verify: (body) => {
                    assert.equal(
                        body.data.some((item) => item._id === class_id),
                        true
                    );
                }
            }
        );

        await test_request(
            "Invalid class ID is rejected when activating",
            "PATCH",
            "/api/classes/activate_class/invalid-id",
            400,
            {
                jar: admin_jar
            }
        );

        await test_request(
            "Unknown class ID returns 404 when activating",
            "PATCH",
            `/api/classes/activate_class/${new mongoose.Types.ObjectId()}`,
            404,
            {
                jar: admin_jar
            }
        );

    } catch (error) {
        failed += 1;

        console.error(
            `\n\x1b[31mTEST RUNNER ERROR\x1b[0m ${error.message}`
        );

    } finally {
        console.log("\nCleaning up temporary test data...");

        if (mongoose.connection.readyState === 1) {
            try {
                if (created_class_ids.length > 0) {
                    await Class.deleteMany({
                        _id: {
                            $in: created_class_ids
                        }
                    });
                }

                if (created_user_ids.length > 0) {
                    await User.deleteMany({
                        _id: {
                            $in: created_user_ids
                        }
                    });
                }

                console.log("Temporary test data removed successfully");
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

        console.log("\n==========================================");
        console.log("       CATALOG API TEST RESULTS");
        console.log("==========================================");
        console.log(`Passed: ${passed}`);
        console.log(`Failed: ${failed}`);
        console.log(`Total:  ${passed + failed}`);
        console.log("==========================================");

        if (failed === 0) {
            console.log("\x1b[32mALL TESTS PASSED\x1b[0m");
        } else {
            console.log("\x1b[31mSOME TESTS FAILED\x1b[0m");
            process.exitCode = 1;
        }
    }
}

main();

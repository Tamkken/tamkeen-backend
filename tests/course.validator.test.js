
const test = require("node:test");
const assert = require("node:assert/strict");

const {
    validate_course_id_param,
    validate_create_course,
    validate_update_course,
    validate_get_courses,
    validate_get_teachers_by_class_subject,
    validate_get_admin_courses,
    validate_my_courses_pagination
} = require("../src/validators/course.validator");

function run_validator(validator, req) {
    let received_error = null;

    validator(req, {}, (error) => {
        received_error = error || null;
    });

    return received_error;
}

const class_id = "65a1b2c3d4e5f67890123456";
const subject_id = "65a1b2c3d4e5f67890123457";
const teacher_id = "65a1b2c3d4e5f67890123458";

function valid_course_body() {
    return {
        title: "Arabic Course",
        description: "Arabic lessons for primary students",
        class_id,
        subject_id,
        price: 300
    };
}

test("create course accepts valid data", () => {
    const req = { body: valid_course_body() };

    const error = run_validator(validate_create_course, req);

    assert.equal(error, null);
    assert.equal(req.body.title, "Arabic Course");
});

test("create course rejects extra fields", () => {
    const body = valid_course_body();
    body.teacher_id = teacher_id;

    const error = run_validator(validate_create_course, { body });

    assert.equal(error.statusCode, 400);
});

test("create course rejects invalid class ID", () => {
    const body = valid_course_body();
    body.class_id = "invalid";

    const error = run_validator(validate_create_course, { body });

    assert.equal(error.statusCode, 400);
});

test("create course rejects invalid subject ID", () => {
    const body = valid_course_body();
    body.subject_id = "invalid";

    const error = run_validator(validate_create_course, { body });

    assert.equal(error.statusCode, 400);
});

test("create course rejects decimal price", () => {
    const body = valid_course_body();
    body.price = 300.5;

    const error = run_validator(validate_create_course, { body });

    assert.equal(error.statusCode, 400);
});

test("create course rejects zero or negative price", () => {
    const body = valid_course_body();
    body.price = 0;

    const error = run_validator(validate_create_course, { body });

    assert.equal(error.statusCode, 400);
});

test("create course rejects unsafe integer price", () => {
    const body = valid_course_body();
    body.price = Number.MAX_SAFE_INTEGER + 1;

    const error = run_validator(validate_create_course, { body });

    assert.equal(error.statusCode, 400);
});

test("create course accepts optional term and academic year", () => {
    const body = valid_course_body();
    body.term = "First Term";
    body.academic_year = "2026-2027";

    const error = run_validator(validate_create_course, { body });

    assert.equal(error, null);
});

test("create course accepts a positive whole-number access duration", () => {
    const body = valid_course_body();
    body.access_duration_days = 30;

    const error = run_validator(validate_create_course, { body });

    assert.equal(error, null);
});

test("create course accepts null access duration for lifetime access", () => {
    const body = valid_course_body();
    body.access_duration_days = null;

    const error = run_validator(validate_create_course, { body });

    assert.equal(error, null);
});

test("create course rejects invalid access durations", () => {
    for (const invalid_duration of [0, -1, 1.5, "30", 36501]) {
        const body = valid_course_body();
        body.access_duration_days = invalid_duration;

        const error = run_validator(validate_create_course, { body });

        assert.equal(error.statusCode, 400, `Expected ${invalid_duration} to be rejected`);
    }
});

test("create course rejects is_active from client", () => {
    const body = valid_course_body();
    body.is_active = false;

    const error = run_validator(validate_create_course, { body });

    assert.equal(error.statusCode, 400);
});

test("update course accepts title and price", () => {
    const req = {
        body: {
            title: "Updated Course Title",
            price: 450
        }
    };

    const error = run_validator(validate_update_course, req);

    assert.equal(error, null);
});

test("update course accepts access duration changes", () => {
    const error = run_validator(validate_update_course, {
        body: { access_duration_days: 45 }
    });

    assert.equal(error, null);
});

test("update course rejects invalid access duration changes", () => {
    const error = run_validator(validate_update_course, {
        body: { access_duration_days: 0 }
    });

    assert.equal(error.statusCode, 400);
});

test("update course rejects empty body", () => {
    const error = run_validator(validate_update_course, { body: {} });

    assert.equal(error.statusCode, 400);
});

test("update course requires class and subject IDs together", () => {
    const error = run_validator(validate_update_course, {
        body: {
            class_id
        }
    });

    assert.equal(error.statusCode, 400);
});

test("update course accepts both class and subject IDs", () => {
    const error = run_validator(validate_update_course, {
        body: {
            class_id,
            subject_id
        }
    });

    assert.equal(error, null);
});

test("update course rejects client ownership changes", () => {
    const error = run_validator(validate_update_course, {
        body: {
            teacher: teacher_id
        }
    });

    assert.equal(error.statusCode, 400);
});

test("course ID validator accepts valid ObjectId", () => {
    const error = run_validator(validate_course_id_param, {
        params: { id: class_id }
    });

    assert.equal(error, null);
});

test("course ID validator rejects invalid ID", () => {
    const error = run_validator(validate_course_id_param, {
        params: { id: "course-123" }
    });

    assert.equal(error.statusCode, 400);
});

test("public course filters accept class and subject IDs", () => {
    const req = {
        query: {
            class_id,
            subject_id,
            page: "2",
            limit: "10"
        }
    };

    const error = run_validator(validate_get_courses, req);

    assert.equal(error, null);
    assert.equal(req.course_filters.page, 2);
    assert.equal(req.course_filters.limit, 10);
});

test("public course filters accept class ID alone for all active subjects", () => {
    const req = {
        query: { class_id }
    };

    const error = run_validator(validate_get_courses, req);

    assert.equal(error, null);
    assert.equal(req.course_filters.class_id, class_id);
    assert.equal(req.course_filters.subject_id, undefined);
});

test("public course filters reject subject ID without class ID", () => {
    const error = run_validator(validate_get_courses, {
        query: { subject_id }
    });

    assert.equal(error.statusCode, 400);
    assert.match(error.message, /class_id is required/);
});

test("public course filters reject invalid teacher ID", () => {
    const error = run_validator(validate_get_courses, {
        query: { teacher_id: "invalid" }
    });

    assert.equal(error.statusCode, 400);
});

test("public course filters reject unsupported query fields", () => {
    const error = run_validator(validate_get_courses, {
        query: { is_active: "false" }
    });

    assert.equal(error.statusCode, 400);
});

test("admin course filters accept active status", () => {
    const req = {
        query: {
            is_active: "false",
            page: "1",
            limit: "20"
        }
    };

    const error = run_validator(validate_get_admin_courses, req);

    assert.equal(error, null);
    assert.equal(req.course_filters.is_active, false);
});

test("admin course filters accept class ID alone", () => {
    const req = {
        query: { class_id, page: "1", limit: "20" }
    };

    const error = run_validator(validate_get_admin_courses, req);

    assert.equal(error, null);
    assert.equal(req.course_filters.class_id, class_id);
    assert.equal(req.course_filters.subject_id, undefined);
});

test("admin course filters reject subject ID without class ID", () => {
    const error = run_validator(validate_get_admin_courses, {
        query: { subject_id }
    });

    assert.equal(error.statusCode, 400);
});

test("admin course filters reject invalid active status", () => {
    const error = run_validator(validate_get_admin_courses, {
        query: { is_active: "yes" }
    });

    assert.equal(error.statusCode, 400);
});

test("my courses pagination accepts defaults", () => {
    const req = { query: {} };

    const error = run_validator(validate_my_courses_pagination, req);

    assert.equal(error, null);
    assert.deepEqual(req.pagination, {
        page: 1,
        limit: 20
    });
});

test("my courses pagination rejects limit above 100", () => {
    const error = run_validator(validate_my_courses_pagination, {
        query: { limit: "101" }
    });

    assert.equal(error.statusCode, 400);
});

test("teacher list requires valid class and subject IDs", () => {
    const req = {
        query: {
            class_id,
            subject_id
        }
    };

    const error = run_validator(validate_get_teachers_by_class_subject, req);

    assert.equal(error, null);
    assert.equal(req.course_filters.class_id, class_id);
    assert.equal(req.course_filters.subject_id, subject_id);
});

test("teacher list rejects missing subject ID", () => {
    const error = run_validator(validate_get_teachers_by_class_subject, {
        query: { class_id }
    });

    assert.equal(error.statusCode, 400);
});

test("teacher list rejects unsupported filters", () => {
    const error = run_validator(validate_get_teachers_by_class_subject, {
        query: {
            class_id,
            subject_id,
            role: "admin"
        }
    });

    assert.equal(error.statusCode, 400);
});

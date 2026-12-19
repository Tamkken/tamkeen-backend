
const test = require("node:test");
const assert = require("node:assert/strict");

const {
    validate_course_id_param,
    validate_lesson_id_param,
    validate_create_lesson,
    validate_update_lesson,
    validate_update_lesson_order,
    validate_empty_body
} = require("../src/validators/lesson.validator");

const valid_course_id = "65a1b2c3d4e5f67890123456";
const valid_lesson_id = "65a1b2c3d4e5f67890123457";

function run_validator(validator, req) {
    let received_error = null;

    validator(req, {}, (error) => {
        received_error = error || null;
    });

    return received_error;
}

function valid_lesson_body(overrides = {}) {
    return {
        course_id: valid_course_id,
        title: "Lesson One",
        description: "Lesson description",
        order: 1,
        video_provider: "provider_name",
        video_asset_id: "asset_123",
        ...overrides
    };
}

test("create lesson accepts valid values and trims text", () => {
    const req = {
        body: valid_lesson_body({
            title: "  Lesson One  ",
            description: "  Lesson description  ",
            video_provider: "  provider_name  ",
            video_asset_id: "  asset_123  "
        })
    };

    assert.equal(run_validator(validate_create_lesson, req), null);
    assert.equal(req.body.title, "Lesson One");
    assert.equal(req.body.description, "Lesson description");
    assert.equal(req.body.video_provider, "provider_name");
    assert.equal(req.body.video_asset_id, "asset_123");
});

test("create lesson accepts an omitted description", () => {
    const body = valid_lesson_body();
    delete body.description;

    assert.equal(run_validator(validate_create_lesson, { body }), null);
});

test("create lesson rejects an invalid course ID", () => {
    const error = run_validator(validate_create_lesson, {
        body: valid_lesson_body({ course_id: "invalid-id" })
    });

    assert.equal(error.statusCode, 400);
});

test("create lesson rejects an invalid title", () => {
    const error = run_validator(validate_create_lesson, {
        body: valid_lesson_body({ title: " " })
    });

    assert.equal(error.statusCode, 400);
});

test("create lesson rejects decimal order", () => {
    const error = run_validator(validate_create_lesson, {
        body: valid_lesson_body({ order: 1.5 })
    });

    assert.equal(error.statusCode, 400);
});

test("create lesson rejects zero order", () => {
    const error = run_validator(validate_create_lesson, {
        body: valid_lesson_body({ order: 0 })
    });

    assert.equal(error.statusCode, 400);
});

test("create lesson rejects a missing video asset ID", () => {
    const error = run_validator(validate_create_lesson, {
        body: valid_lesson_body({ video_asset_id: " " })
    });

    assert.equal(error.statusCode, 400);
});

test("create lesson rejects frontend-controlled access fields", () => {
    const error = run_validator(validate_create_lesson, {
        body: valid_lesson_body({
            is_free: true,
            can_watch: true,
            is_archived: false
        })
    });

    assert.equal(error.statusCode, 400);
});

test("update lesson accepts title and description", () => {
    const req = {
        body: {
            title: "  Updated title  ",
            description: "  Updated description  "
        }
    };

    assert.equal(run_validator(validate_update_lesson, req), null);
    assert.equal(req.body.title, "Updated title");
    assert.equal(req.body.description, "Updated description");
});

test("update lesson rejects an empty body", () => {
    const error = run_validator(validate_update_lesson, { body: {} });

    assert.equal(error.statusCode, 400);
});

test("update lesson rejects video asset changes", () => {
    const error = run_validator(validate_update_lesson, {
        body: { video_asset_id: "replacement_asset" }
    });

    assert.equal(error.statusCode, 400);
});

test("update order accepts a positive integer", () => {
    assert.equal(
        run_validator(validate_update_lesson_order, { body: { order: 5 } }),
        null
    );
});

test("update order rejects extra fields", () => {
    const error = run_validator(validate_update_lesson_order, {
        body: {
            order: 5,
            course_id: valid_course_id
        }
    });

    assert.equal(error.statusCode, 400);
});

test("course ID parameter accepts a valid ObjectId", () => {
    assert.equal(
        run_validator(validate_course_id_param, {
            params: { course_id: valid_course_id }
        }),
        null
    );
});

test("lesson ID parameter rejects an invalid ObjectId", () => {
    const error = run_validator(validate_lesson_id_param, {
        params: { id: "invalid-id" }
    });

    assert.equal(error.statusCode, 400);
});

test("archive and restore accept an empty body", () => {
    assert.equal(run_validator(validate_empty_body, {}), null);
    assert.equal(run_validator(validate_empty_body, { body: {} }), null);
});

test("archive and restore reject client-supplied fields", () => {
    const error = run_validator(validate_empty_body, {
        body: { is_archived: false }
    });

    assert.equal(error.statusCode, 400);
});

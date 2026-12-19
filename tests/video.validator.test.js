const test = require("node:test");
const assert = require("node:assert/strict");
const { validate_create_video_upload } = require("../src/validators/video.validator");
const { validate_create_lesson } = require("../src/validators/lesson.validator");

function run_middleware(middleware, req) {
    let next_error = null;
    let next_called = false;
    middleware(req, {}, (error) => {
        next_called = true;
        next_error = error || null;
    });
    return { next_called, next_error };
}

test("create upload accepts valid course ID and title", () => {
    const result = run_middleware(validate_create_video_upload, {
        body: {
            course_id: "507f1f77bcf86cd799439011",
            title: "Algebra lesson 1"
        }
    });
    assert.equal(result.next_called, true);
    assert.equal(result.next_error, null);
});

test("create upload rejects an injected teacher ID", () => {
    const result = run_middleware(validate_create_video_upload, {
        body: {
            course_id: "507f1f77bcf86cd799439011",
            title: "Algebra lesson 1",
            teacher_id: "507f1f77bcf86cd799439011"
        }
    });
    assert.equal(result.next_error.statusCode, 400);
});

test("create upload rejects malformed course ID", () => {
    const result = run_middleware(validate_create_video_upload, {
        body: { course_id: "not-an-object-id", title: "Algebra lesson 1" }
    });
    assert.equal(result.next_error.statusCode, 400);
});

test("lesson creation keeps the existing provider field contract", () => {
    const result = run_middleware(validate_create_lesson, {
        body: {
            course_id: "507f1f77bcf86cd799439011",
            title: "Algebra lesson 1",
            description: "",
            order: 1,
            video_provider: "external_provider",
            video_asset_id: "external-video"
        }
    });
    assert.equal(result.next_error, null);
});

test("lesson creation accepts a Bunny provider asset ID at validator level", () => {
    const result = run_middleware(validate_create_lesson, {
        body: {
            course_id: "507f1f77bcf86cd799439011",
            title: "Algebra lesson 1",
            description: "",
            order: 1,
            video_provider: "bunny_stream",
            video_asset_id: "11111111-2222-4333-8444-555555555555"
        }
    });
    assert.equal(result.next_error, null);
});

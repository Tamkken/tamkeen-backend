const test = require("node:test");
const assert = require("node:assert/strict");

const {
    build_active_class_course_filter
} = require("../src/utils/course_filters");

const class_id = "65a1b2c3d4e5f67890123456";
const active_subject_id = "65a1b2c3d4e5f67890123457";
const inactive_subject_id = "65a1b2c3d4e5f67890123458";

test("class-only filter includes all active subjects in that class", () => {
    const filter = build_active_class_course_filter(class_id, [
        { _id: active_subject_id, is_active: true },
        { _id: inactive_subject_id, is_active: false }
    ]);

    assert.deepEqual(filter, {
        class: class_id,
        subject_id: { $in: [active_subject_id] }
    });
});

test("class-only filter excludes inactive subjects", () => {
    const filter = build_active_class_course_filter(class_id, [
        { _id: inactive_subject_id, is_active: false }
    ]);

    assert.equal(filter, null);
});

test("class-only filter safely handles an empty subjects array", () => {
    assert.equal(build_active_class_course_filter(class_id, []), null);
});

test("class-only filter safely handles invalid subjects input", () => {
    assert.equal(build_active_class_course_filter(class_id, null), null);
});

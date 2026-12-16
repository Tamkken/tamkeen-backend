const test = require("node:test");
const assert = require("node:assert/strict");

const {
    validate_class_id_param,
    validate_class_and_subject_ids,
    validate_create_class,
    validate_update_class,
    validate_add_subject,
    validate_get_all_classes,
    validate_get_all_classes_admin
} = require("../src/validators/class.validator");

function run_validator(validator, req) {
    let received_error = null;

    validator(req, {}, (error) => {
        received_error = error || null;
    });

    return received_error;
}

test("create class accepts a valid name and education stage", () => {
    const req = {
        body: {
            name: "  الصف الثاني الابتدائي  ",
            education_stage: "primary"
        }
    };

    const error = run_validator(validate_create_class, req);

    assert.equal(error, null);
    assert.equal(req.body.name, "الصف الثاني الابتدائي");
});

test("create class accepts embedded subjects", () => {
    const req = {
        body: {
            name: "الصف الثاني الابتدائي",
            education_stage: "primary",
            subjects: [
                { name: "اللغة العربية" },
                { name: "الرياضيات" }
            ]
        }
    };

    const error = run_validator(validate_create_class, req);

    assert.equal(error, null);
    assert.equal(req.body.subjects.length, 2);
    assert.equal(req.body.subjects[0].name, "اللغة العربية");
});

test("create class rejects client-supplied subject IDs and status fields", () => {
    const error = run_validator(validate_create_class, {
        body: {
            name: "الصف الثاني الابتدائي",
            education_stage: "primary",
            subjects: [
                {
                    name: "الرياضيات",
                    _id: "65a1b2c3d4e5f67890123456",
                    is_active: false
                }
            ]
        }
    });

    assert.equal(error.statusCode, 400);
});

test("create class rejects more than 20 subjects", () => {
    const subjects = Array.from({ length: 21 }, (_, index) => ({
        name: `Subject ${index + 1}`
    }));

    const error = run_validator(validate_create_class, {
        body: {
            name: "الصف الثاني الابتدائي",
            education_stage: "primary",
            subjects
        }
    });

    assert.equal(error.statusCode, 400);
});

test("create class rejects duplicate subject names", () => {
    const error = run_validator(validate_create_class, {
        body: {
            name: "الصف الثاني الابتدائي",
            education_stage: "primary",
            subjects: [
                { name: "Mathematics" },
                { name: "mathematics" }
            ]
        }
    });

    assert.equal(error.statusCode, 400);
});

test("create class rejects an unsupported education stage", () => {
    const error = run_validator(validate_create_class, {
        body: {
            name: "الصف الأول",
            education_stage: "university"
        }
    });

    assert.equal(error.statusCode, 400);
});

test("create class rejects extra fields", () => {
    const error = run_validator(validate_create_class, {
        body: {
            name: "الصف الأول الابتدائي",
            education_stage: "primary",
            is_active: false
        }
    });

    assert.equal(error.statusCode, 400);
});

test("update class requires at least one supported field", () => {
    const error = run_validator(validate_update_class, {
        body: {}
    });

    assert.equal(error.statusCode, 400);
});

test("update class accepts a valid education stage", () => {
    const error = run_validator(validate_update_class, {
        body: {
            education_stage: "preparatory"
        }
    });

    assert.equal(error, null);
});

test("class ID validator accepts a valid ObjectId", () => {
    const error = run_validator(validate_class_id_param, {
        params: {
            id: "65a1b2c3d4e5f67890123456"
        }
    });

    assert.equal(error, null);
});

test("class ID validator rejects an invalid ID", () => {
    const error = run_validator(validate_class_id_param, {
        params: {
            id: "invalid-id"
        }
    });

    assert.equal(error.statusCode, 400);
});

test("class and subject ID validator rejects an invalid subject ID", () => {
    const error = run_validator(validate_class_and_subject_ids, {
        params: {
            id: "65a1b2c3d4e5f67890123456",
            subject_id: "invalid-id"
        }
    });

    assert.equal(error.statusCode, 400);
});

test("add subject accepts and trims a valid subject name", () => {
    const req = {
        body: {
            name: "  الرياضيات  "
        }
    };

    const error = run_validator(validate_add_subject, req);

    assert.equal(error, null);
    assert.equal(req.body.name, "الرياضيات");
});

test("add subject rejects additional fields", () => {
    const error = run_validator(validate_add_subject, {
        body: {
            name: "الرياضيات",
            is_active: false
        }
    });

    assert.equal(error.statusCode, 400);
});

test("public class list accepts an education stage filter", () => {
    const req = {
        query: {
            education_stage: "secondary"
        }
    };

    const error = run_validator(validate_get_all_classes, req);

    assert.equal(error, null);
    assert.deepEqual(req.class_filters, {
        education_stage: "secondary"
    });
});

test("public class list rejects inactive filter", () => {
    const error = run_validator(validate_get_all_classes, {
        query: {
            is_active: "false"
        }
    });

    assert.equal(error.statusCode, 400);
});

test("admin class list converts is_active filter to boolean", () => {
    const req = {
        query: {
            education_stage: "primary",
            is_active: "false"
        }
    };

    const error = run_validator(validate_get_all_classes_admin, req);

    assert.equal(error, null);
    assert.deepEqual(req.class_filters, {
        education_stage: "primary",
        is_active: false
    });
});

test("admin class list rejects invalid is_active filter", () => {
    const error = run_validator(validate_get_all_classes_admin, {
        query: {
            is_active: "yes"
        }
    });

    assert.equal(error.statusCode, 400);
});
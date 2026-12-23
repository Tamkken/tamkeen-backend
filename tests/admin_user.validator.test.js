
const test = require("node:test");
const assert = require("node:assert/strict");

const {
    validate_get_all_users,
    validate_user_id_param,
    validate_reject_teacher
} = require("../src/validators/user.validator");

function run_validator(validator, req) {
    let received_error = null;

    validator(req, {}, (error) => {
        received_error = error || null;
    });

    return received_error;
}

test("admin user list accepts supported filters", () => {
    const req = {
        query: {
            page: "2",
            limit: "10",
            role: "teacher",
            account_status: "active",
            approval_status: "pending"
        }
    };

    const error = run_validator(validate_get_all_users, req);

    assert.equal(error, null);
    assert.deepEqual(req.pagination, {
        page: 2,
        limit: 10,
        filters: {
            role: "teacher",
            account_status: "active",
            approval_status: "pending"
        }
    });
});

test("admin user list rejects unsupported query fields", () => {
    const error = run_validator(validate_get_all_users, {
        query: {
            role: "teacher",
            password: "anything"
        }
    });

    assert.equal(error.statusCode, 400);
});

test("admin user list rejects invalid role filters", () => {
    const error = run_validator(validate_get_all_users, {
        query: {
            role: "superadmin"
        }
    });

    assert.equal(error.statusCode, 400);
});

test("admin user list rejects array filters", () => {
    const error = run_validator(validate_get_all_users, {
        query: {
            role: ["teacher", "student"]
        }
    });

    assert.equal(error.statusCode, 400);
});

test("user ID validator accepts a valid MongoDB ObjectId", () => {
    const error = run_validator(validate_user_id_param, {
        params: {
            id: "65a1b2c3d4e5f67890123456"
        }
    });

    assert.equal(error, null);
});

test("user ID validator rejects an invalid ID", () => {
    const error = run_validator(validate_user_id_param, {
        params: {
            id: "not-an-object-id"
        }
    });

    assert.equal(error.statusCode, 400);
});

test("reject teacher validator requires a non-empty reason", () => {
    const error = run_validator(validate_reject_teacher, {
        body: {
            rejection_reason: "   "
        }
    });

    assert.equal(error.statusCode, 400);
});

test("reject teacher validator trims a valid reason", () => {
    const req = {
        body: {
            rejection_reason: "  Missing teaching qualifications  "
        }
    };

    const error = run_validator(validate_reject_teacher, req);

    assert.equal(error, null);
    assert.equal(req.body.rejection_reason, "Missing teaching qualifications");
});

test("reject teacher validator rejects extra fields", () => {
    const error = run_validator(validate_reject_teacher, {
        body: {
            rejection_reason: "Incomplete profile",
            role: "admin"
        }
    });

    assert.equal(error.statusCode, 400);
});

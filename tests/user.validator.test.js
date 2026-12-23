const test = require("node:test");
const assert = require("node:assert/strict");

const {
    validate_register_user,
    validate_login_user,
    validate_update_profile
} = require("../src/validators/user.validator");

function run_validator(validator, body) {
    let received_error = null;
    let next_called = false;

    validator({ body }, {}, (error) => {
        received_error = error || null;
        next_called = true;
    });

    return {
        received_error,
        next_called
    };
}

test("register validator accepts valid user data", () => {
    const result = run_validator(validate_register_user, {
        name: "Mohamed Ali",
        email: "mohamed@example.com",
        password: "StrongPass123"
    });

    assert.equal(result.received_error, null);
    assert.equal(result.next_called, true);
});

test("register validator rejects an invalid email", () => {
    const result = run_validator(validate_register_user, {
        name: "Mohamed Ali",
        email: "invalid-email",
        password: "StrongPass123"
    });

    assert.equal(result.received_error.statusCode, 400);
    assert.equal(result.received_error.message, "A valid email is required");
});

test("register validator rejects passwords longer than bcrypt byte limit", () => {
    const result = run_validator(validate_register_user, {
        name: "Mohamed Ali",
        email: "mohamed@example.com",
        password: "a".repeat(73)
    });

    assert.equal(result.received_error.statusCode, 400);
});

test("login validator requires email and password", () => {
    const result = run_validator(validate_login_user, {
        email: "mohamed@example.com",
        password: ""
    });

    assert.equal(result.received_error.statusCode, 400);
    assert.equal(result.received_error.message, "Password is required");
});

test("profile validator requires a valid name", () => {
    const result = run_validator(validate_update_profile, {
        name: "M"
    });

    assert.equal(result.received_error.statusCode, 400);
});


test("register validator rejects a client-supplied role", () => {
    const result = run_validator(validate_register_user, {
        name: "Mohamed Ali",
        email: "mohamed@example.com",
        password: "StrongPass123",
        role: "admin"
    });

    assert.equal(result.received_error.statusCode, 400);
    assert.equal(result.received_error.message, "Request contains unsupported fields");
});

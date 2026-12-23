const test = require("node:test");
const assert = require("node:assert/strict");

const { authorize_roles, require_approved_teacher } = require("../src/middleware/auth.middleware");

function run_middleware(middleware, req) {
    let received_error = null;
    let next_called = false;

    middleware(req, {}, (error) => {
        received_error = error || null;
        next_called = true;
    });

    return {
        received_error,
        next_called
    };
}

test("authorize_roles allows an allowed role", () => {
    const result = run_middleware(authorize_roles("admin"), {
        user: { role: "admin" }
    });

    assert.equal(result.received_error, null);
    assert.equal(result.next_called, true);
});

test("authorize_roles blocks a role that is not allowed", () => {
    const result = run_middleware(authorize_roles("admin"), {
        user: { role: "student" }
    });

    assert.equal(result.received_error.statusCode, 403);
});

test("require_approved_teacher blocks a pending teacher", () => {
    const result = run_middleware(require_approved_teacher, {
        user: {
            role: "teacher",
            approval_status: "pending"
        }
    });

    assert.equal(result.received_error.statusCode, 403);
    assert.equal(result.received_error.message, "Your teacher account is waiting for admin approval");
});

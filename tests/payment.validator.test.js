
const test = require("node:test");
const assert = require("node:assert/strict");

const {
    validate_create_payment,
    validate_payment_id_param,
    validate_get_my_payments,
    validate_kashier_webhook
} = require("../src/validators/payment.validator");

function run_validator(validator, req) {
    let received_error = null;

    validator(req, {}, (error) => {
        received_error = error || null;
    });

    return received_error;
}

const valid_course_id = "65a1b2c3d4e5f67890123456";
const valid_payment_id = "65a1b2c3d4e5f67890123457";

test("create payment accepts a valid course ID", () => {
    const error = run_validator(validate_create_payment, {
        body: { course_id: valid_course_id }
    });

    assert.equal(error, null);
});

test("create payment rejects client-supplied amount", () => {
    const error = run_validator(validate_create_payment, {
        body: {
            course_id: valid_course_id,
            amount: 1
        }
    });

    assert.equal(error.statusCode, 400);
});

test("create payment rejects an invalid course ID", () => {
    const error = run_validator(validate_create_payment, {
        body: { course_id: "not-an-object-id" }
    });

    assert.equal(error.statusCode, 400);
});

test("payment ID parameter accepts a valid ObjectId", () => {
    const error = run_validator(validate_payment_id_param, {
        params: { id: valid_payment_id }
    });

    assert.equal(error, null);
});

test("payment ID parameter rejects an invalid ObjectId", () => {
    const error = run_validator(validate_payment_id_param, {
        params: { id: "bad-id" }
    });

    assert.equal(error.statusCode, 400);
});

test("payment pagination accepts valid values", () => {
    const req = { query: { page: "2", limit: "20" } };
    const error = run_validator(validate_get_my_payments, req);

    assert.equal(error, null);
    assert.deepEqual(req.pagination, { page: 2, limit: 20 });
});

test("payment pagination rejects a limit above 50", () => {
    const error = run_validator(validate_get_my_payments, {
        query: { page: "1", limit: "100" }
    });

    assert.equal(error.statusCode, 400);
});

test("Kashier webhook validates the basic event shape", () => {
    const error = run_validator(validate_kashier_webhook, {
        body: {
            event: "pay",
            data: {
                signatureKeys: ["amount", "currency"]
            }
        }
    });

    assert.equal(error, null);
});

test("Kashier webhook rejects a missing signatureKeys array", () => {
    const error = run_validator(validate_kashier_webhook, {
        body: {
            event: "pay",
            data: {}
        }
    });

    assert.equal(error.statusCode, 400);
});

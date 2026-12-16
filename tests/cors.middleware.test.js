const test = require("node:test");
const assert = require("node:assert/strict");
const { create_cors_middleware } = require("../src/middleware/cors.middleware");

function create_response() {
    return {
        headers: {},
        status_code: 200,
        ended: false,
        setHeader(name, value) {
            this.headers[name.toLowerCase()] = value;
        },
        vary(value) {
            this.headers.vary = value;
        },
        status(code) {
            this.status_code = code;
            return this;
        },
        end() {
            this.ended = true;
            return this;
        }
    };
}

function run_middleware(middleware, request) {
    const response = create_response();
    let next_called = false;

    middleware(request, response, () => {
        next_called = true;
    });

    return { response, next_called };
}

test("allows the configured frontend origin and credentials", () => {
    const middleware = create_cors_middleware("http://localhost:5500");
    const { response, next_called } = run_middleware(middleware, {
        method: "GET",
        headers: { origin: "http://localhost:5500" }
    });

    assert.equal(next_called, true);
    assert.equal(response.headers["access-control-allow-origin"], "http://localhost:5500");
    assert.equal(response.headers["access-control-allow-credentials"], "true");
});

test("answers an allowed JSON preflight with 204", () => {
    const middleware = create_cors_middleware("http://localhost:5500");
    const { response, next_called } = run_middleware(middleware, {
        method: "OPTIONS",
        headers: {
            origin: "http://localhost:5500",
            "access-control-request-method": "POST",
            "access-control-request-headers": "content-type"
        }
    });

    assert.equal(next_called, false);
    assert.equal(response.status_code, 204);
    assert.equal(response.ended, true);
});

test("rejects a frontend origin that is not on the allowlist", () => {
    const middleware = create_cors_middleware("http://localhost:5500");
    const { response, next_called } = run_middleware(middleware, {
        method: "OPTIONS",
        headers: {
            origin: "http://localhost:5501",
            "access-control-request-method": "POST"
        }
    });

    assert.equal(next_called, false);
    assert.equal(response.status_code, 403);
    assert.equal(response.headers["access-control-allow-origin"], undefined);
});

test("rejects unapproved request headers in preflight", () => {
    const middleware = create_cors_middleware("http://localhost:5500");
    const { response } = run_middleware(middleware, {
        method: "OPTIONS",
        headers: {
            origin: "http://localhost:5500",
            "access-control-request-method": "POST",
            "access-control-request-headers": "content-type, x-untrusted-header"
        }
    });

    assert.equal(response.status_code, 403);
});

test("supports more than one configured frontend origin", () => {
    const middleware = create_cors_middleware(
        "http://localhost:5500, http://127.0.0.1:5500"
    );
    const { response } = run_middleware(middleware, {
        method: "GET",
        headers: { origin: "http://127.0.0.1:5500" }
    });

    assert.equal(response.headers["access-control-allow-origin"], "http://127.0.0.1:5500");
});

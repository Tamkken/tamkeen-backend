const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const express = require("express");

const {
    build_payment_webhook_limiter
} = require("../src/middleware/rate_limit.middleware");
const { validate_resolve_review } = require("../src/validators/payment.validator");

function listen(app) {
    return new Promise((resolve) => {
        const server = app.listen(0, "127.0.0.1", () => resolve(server));
    });
}

function post(server, path, body = "{}") {
    return new Promise((resolve, reject) => {
        const request = http.request(
            {
                host: "127.0.0.1",
                port: server.address().port,
                path,
                method: "POST",
                headers: { "Content-Type": "application/json" }
            },
            (response) => {
                response.resume();
                response.on("end", () => resolve(response.statusCode));
            }
        );
        request.on("error", reject);
        request.end(body);
    });
}

test("genuine webhook deliveries never use up the limiter, forged ones do", async () => {
    const app = express();
    app.use(express.json());
    app.use(build_payment_webhook_limiter(3));
    app.post("/ok", (req, res) => res.status(200).end());
    app.post("/duplicate", (req, res) => res.status(409).end());
    app.post("/forged", (req, res) => res.status(401).end());

    const server = await listen(app);

    try {
        // Far more genuine calls than the limit: all pass.
        for (let i = 0; i < 10; i += 1) {
            assert.equal(await post(server, "/ok"), 200);
            assert.equal(await post(server, "/duplicate"), 409);
        }

        // Forged calls are counted and eventually blocked.
        const statuses = [];
        for (let i = 0; i < 5; i += 1) {
            statuses.push(await post(server, "/forged"));
        }

        assert.deepEqual(statuses.slice(0, 3), [401, 401, 401]);
        assert.equal(statuses[4], 429);

        // Even while blocked, the limiter protects Kashier's real path the
        // same way: this IP is now throttled, which is the point.
        assert.equal(await post(server, "/ok"), 429);
    } finally {
        server.close();
    }
});

test("resolve-review validator accepts a short note and rejects unknown fields", () => {
    const run = (body) => {
        const req = { body };
        let error = null;
        validate_resolve_review(req, {}, (value) => { error = value || null; });
        return { req, error };
    };

    assert.equal(run({ note: "  refunded manually  " }).req.body.note, "refunded manually");
    assert.equal(run(undefined).error, null);
    assert.equal(run({ note: "x".repeat(251) }).error.statusCode, 400);
    assert.equal(run({ note: 5 }).error.statusCode, 400);
    assert.equal(run({ other: "x" }).error.statusCode, 400);
    assert.equal(run([]).error.statusCode, 400);
});

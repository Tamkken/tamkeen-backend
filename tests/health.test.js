const test = require("node:test");
const assert = require("node:assert/strict");
const app = require("../src/app");

async function start_test_server() {
    const server = app.listen(0, "127.0.0.1");

    await new Promise((resolve, reject) => {
        server.once("listening", resolve);
        server.once("error", reject);
    });

    return server;
}

async function close_test_server(server) {
    server.closeAllConnections();

    await new Promise((resolve, reject) => {
        server.close((error) => {
            if (error) {
                return reject(error);
            }

            return resolve();
        });
    });
}

test("GET /api/health returns the API status", async () => {
    const server = await start_test_server();

    try {
        const address = server.address();
        const response = await fetch(`http://127.0.0.1:${address.port}/api/health`);
        const response_data = await response.json();

        assert.equal(response.status, 200);
        assert.equal(response_data.success, true);
        assert.equal(response_data.message, "EduAI API is running");
        assert.equal(response_data.data.status, "ok");
        assert.equal(typeof response_data.data.timestamp, "string");
    } finally {
        await close_test_server(server);
    }
});

test("Unknown routes return a standard 404 response", async () => {
    const server = await start_test_server();

    try {
        const address = server.address();
        const response = await fetch(`http://127.0.0.1:${address.port}/api/unknown`);
        const response_data = await response.json();

        assert.equal(response.status, 404);
        assert.equal(response_data.success, false);
        assert.equal(response_data.message, "Route /api/unknown was not found");
        assert.equal(response_data.data, null);
    } finally {
        await close_test_server(server);
    }
});

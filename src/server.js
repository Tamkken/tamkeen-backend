require("dotenv").config();

const mongoose = require("mongoose");

const app = require("./app");
const connect_DB = require("./config/db");
const {
    assert_transactions_supported,
    ensure_critical_indexes
} = require("./config/db");
const {
    get_kashier_config,
    get_kashier_config_warnings
} = require("./config/kashier");

const port = Number(process.env.PORT) || 5000;
const is_production = process.env.NODE_ENV === "production";

if (!process.env.JWT_SECRET || Buffer.byteLength(process.env.JWT_SECRET, "utf8") < 32) {
    console.error("JWT_SECRET must contain at least 32 bytes");
    process.exit(1);
}

// Fail fast on a broken Kashier setup instead of discovering it on the first
// student checkout. Outside production it only warns so the rest of the
// platform can still be developed without payment credentials.
try {
    const kashier = get_kashier_config();
    console.log(`Kashier configured in ${kashier.mode} mode`);

    for (const warning of get_kashier_config_warnings(kashier)) {
        console.warn("[KASHIER CONFIG WARNING]", warning);
    }
} catch (error) {
    if (is_production) {
        console.error("Invalid Kashier configuration:", error.message);
        process.exit(1);
    }

    console.warn("[KASHIER CONFIG WARNING]", error.message);
}

let server = null;
let shutting_down = false;

// Let in-flight requests (especially payment webhooks that are halfway through
// a transaction) finish before the process exits during a deploy/restart.
function shutdown(signal) {
    if (shutting_down) {
        return;
    }

    shutting_down = true;
    console.log(`${signal} received, shutting down gracefully`);

    const force_exit = setTimeout(() => {
        console.error("Graceful shutdown timed out, forcing exit");
        process.exit(1);
    }, 15000);
    force_exit.unref();

    const close_database = () => mongoose.disconnect()
        .catch((error) => console.error("Error while closing MongoDB:", error.message))
        .finally(() => process.exit(0));

    if (!server) {
        close_database();
        return;
    }

    server.close(() => close_database());
    // Idle keep-alive sockets would otherwise hold close() open.
    if (typeof server.closeIdleConnections === "function") {
        server.closeIdleConnections();
    }
}

process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));

// A rejected promise that nobody handled must be visible in the logs. A
// payment path must never fail silently.
process.on("unhandledRejection", (reason) => {
    console.error("[UNHANDLED REJECTION]", reason instanceof Error ? reason.stack : reason);
});

connect_DB()
    .then(async () => {
        try {
            await assert_transactions_supported();
        } catch (error) {
            if (is_production) {
                throw error;
            }

            console.warn("[MONGODB WARNING]", error.message);
        }

        await ensure_critical_indexes();

        server = app.listen(port, () => {
            console.log(`EduAI API is running on port ${port}`);
        });

        server.on("error", (error) => {
            console.error("Failed to start EduAI API:", error.message);
            process.exit(1);
        });
    })
    .catch((error) => {
        console.error("Failed to start EduAI API:", error.message);
        process.exit(1);
    });

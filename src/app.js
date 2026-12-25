const express = require("express");
const path = require("node:path");
const cookie_parser = require("cookie-parser");

const cors_middleware = require("./middleware/cors.middleware");
const { security_headers, no_store } = require("./middleware/security.middleware");
const health_router = require("./routes/health.router");
const user_router = require("./routes/user.router");
const class_router = require("./routes/class.router");
const course_router = require("./routes/course.router");
const lesson_router = require("./routes/lesson.router");
const exam_router = require("./routes/exam.router");
const video_router = require("./routes/video.router");
const payment_router = require("./routes/payment.router");
const not_found = require("./middleware/not_found.middleware");
const error_handler = require("./middleware/error.middleware");

const app = express();

// Do not advertise the framework to scanners.
app.disable("x-powered-by");

// Trust only the configured reverse-proxy topology. For local ngrok tunnels,
// TRUST_PROXY=loopback trusts the local ngrok agent without trusting arbitrary clients.
const trust_proxy_setting = String(process.env.TRUST_PROXY || "loopback").trim();
if (/^\d+$/.test(trust_proxy_setting)) {
    app.set("trust proxy", Number(trust_proxy_setting));
} else {
    app.set("trust proxy", trust_proxy_setting);
}

const public_directory = path.join(__dirname, "..", "public");

// CORS must run before body parsing and API routes so browser preflight
// requests are handled before authentication middleware.
app.use(security_headers);
app.use(cors_middleware);
// Payment/webhook bodies are a few KB. A smaller ceiling on these routes keeps
// a public, unauthenticated endpoint from buffering a megabyte per request.
app.use("/api/payments", express.json({ limit: "32kb" }));
app.use(express.json({ limit: "1mb" }));
app.use(express.urlencoded({ extended: true }));
app.use(cookie_parser());

// Kashier returns the customer's browser here. Serve the real SPA instead of
// a plain-text message, on the same origin that owns the EduAI auth cookies.
app.get("/payment-result", (req, res) => {
    return res.sendFile(path.join(public_directory, "index.html"));
});

app.use("/api", health_router);
app.use("/api/users", user_router);
app.use("/api/classes", class_router);
app.use("/api/courses", course_router);
app.use("/api/lessons", lesson_router);
app.use("/api/exams", exam_router);
app.use("/api/videos", video_router);
app.use("/api/payments", no_store, payment_router);

// Serve the frontend at / and its assets at /assets/* on this same origin.
app.use(express.static(public_directory, {
    index: "index.html",
    extensions: ["html"]
}));

app.use(not_found);
app.use(error_handler);

module.exports = app;

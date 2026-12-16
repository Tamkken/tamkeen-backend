const { rateLimit, ipKeyGenerator } = require("express-rate-limit");

// Payment endpoints are limited per logged-in student (falling back to the IP)
// so students sharing one NAT/mobile network do not block each other.
function student_key(req) {
    return req.user && req.user._id
        ? `student:${String(req.user._id)}`
        : ipKeyGenerator(req.ip);
}

const login_limiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 5,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    skipSuccessfulRequests: true,
    message: {
        success: false,
        message: "Too many login attempts. Please try again later."
    }
});

const register_limiter = rateLimit({
    windowMs: 60 * 60 * 1000,
    limit: 5,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    message: {
        success: false,
        message: "Too many registration attempts. Please try again later."
    }
});

const refresh_limiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 20,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    message: {
        success: false,
        message: "Too many session refresh attempts. Please try again later."
    }
});

const payment_reconciliation_limiter = rateLimit({
    windowMs: 5 * 60 * 1000,
    limit: 20,
    keyGenerator: student_key,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    message: {
        success: false,
        message: "Too many payment status checks. Please try again shortly."
    }
});

// Every call can open a Kashier session, so cap how fast one student can do it.
const payment_creation_limiter = rateLimit({
    windowMs: 10 * 60 * 1000,
    limit: 10,
    keyGenerator: student_key,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    message: {
        success: false,
        message: "Too many payment attempts. Please try again later."
    }
});

// The webhook endpoint is public, so anyone can send forged calls to it. If
// every request counted, a flood of fakes (or a shared proxy IP) could use up
// the budget and make real Kashier deliveries answer 429. Only requests that
// are rejected as malformed (400) or badly signed (401) are counted: genuine
// deliveries (200 / 409 duplicate / 5xx we want retried) never consume it.
function build_payment_webhook_limiter(limit = 60) {
    return rateLimit({
        windowMs: 60 * 1000,
        limit,
        skipSuccessfulRequests: true,
        requestWasSuccessful: (req, res) =>
            res.statusCode !== 400 && res.statusCode !== 401,
        standardHeaders: "draft-8",
        legacyHeaders: false,
        message: {
            success: false,
            message: "Too many requests"
        }
    });
}

const payment_webhook_limiter = build_payment_webhook_limiter();

module.exports = {
    login_limiter,
    register_limiter,
    refresh_limiter,
    payment_reconciliation_limiter,
    payment_creation_limiter,
    payment_webhook_limiter,
    build_payment_webhook_limiter
};

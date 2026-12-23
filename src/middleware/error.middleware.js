
const error_handler = (error, req, res, next) => {
    let status_code = error.statusCode || 500;

    let message = status_code >= 500
        ? "Internal server error"
        : error.message;

    if (
        error.name === "ValidationError" ||
        error.name === "CastError"
    ) {
        status_code = 400;

        message = error.name === "ValidationError"
            ? "Submitted data is invalid"
            : "Invalid value provided";
    }

    if (error.code === 11000) {
        status_code = 409;
        message = "A record with these details already exists";
    }

    // Log unexpected server errors only.
    // Expected 4xx responses should not produce stack traces.
    if (status_code >= 500) {
        console.error("\n[SERVER ERROR]", {
            method: req.method,
            path: req.originalUrl,
            status_code,
            message: error.message,
            stack: error.stack
        });
    }

    return res.status(status_code).json({
        success: false,
        message,
        data: null
    });
};

module.exports = error_handler;

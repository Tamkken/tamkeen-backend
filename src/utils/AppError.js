function AppError(message, status_code = 500) {
    const error = new Error(message);

    error.statusCode = status_code;

    return error;
}

module.exports = AppError;

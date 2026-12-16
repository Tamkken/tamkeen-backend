const AppError = require("../utils/AppError");

const not_found = (req, res, next) => {
    return next(AppError(`Route ${req.originalUrl} was not found`, 404));
};

module.exports = not_found;

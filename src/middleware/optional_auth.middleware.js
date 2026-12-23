
const { protect } = require("./auth.middleware");
const { auth_cookie_name } = require("../utils/auth_cookie");

const optional_protect = (req, res, next) => {
    const token = req.cookies && req.cookies[auth_cookie_name];

    if (!token) {
        return next();
    }

    return protect(req, res, next);
};

module.exports = {
    optional_protect
};

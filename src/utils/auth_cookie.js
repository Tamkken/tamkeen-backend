
const auth_cookie_name = "eduai_token";
const refresh_cookie_name = "eduai_refresh_token";

function get_auth_cookie_options() {
    return {
        httpOnly: true,
        secure: process.env.NODE_ENV === "production",
        sameSite: process.env.NODE_ENV === "production" ? "none" : "lax",
        path: "/api"
    };
}

function get_refresh_cookie_options() {
    return {
        httpOnly: true,
        secure: process.env.NODE_ENV === "production",
        sameSite: process.env.NODE_ENV === "production" ? "none" : "lax",
        path: "/api/users/refresh"
    };
}

module.exports = {
    auth_cookie_name,
    refresh_cookie_name,
    get_auth_cookie_options,
    get_refresh_cookie_options
};

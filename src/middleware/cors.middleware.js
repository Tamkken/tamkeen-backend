const ALLOWED_METHODS = new Set([
    "GET",
    "POST",
    "PATCH",
    "PUT",
    "DELETE",
    "OPTIONS"
]);

const ALLOWED_HEADERS = new Set([
    "content-type",
    "authorization"
]);

function parse_frontend_origins(value) {
    if (!value || !value.trim()) {
        return new Set();
    }

    const origins = value
        .split(",")
        .map((item) => item.trim())
        .filter(Boolean);

    return new Set(origins.map((origin) => {
        let parsed_url;

        try {
            parsed_url = new URL(origin);
        } catch (error) {
            throw new Error(`Invalid FRONTEND_URL origin: ${origin}`);
        }

        if (
            !["http:", "https:"].includes(parsed_url.protocol) ||
            parsed_url.username ||
            parsed_url.password ||
            parsed_url.pathname !== "/" ||
            parsed_url.search ||
            parsed_url.hash
        ) {
            throw new Error(
                `FRONTEND_URL must contain origins only (scheme + host + port): ${origin}`
            );
        }

        return parsed_url.origin;
    }));
}

function create_cors_middleware(frontend_url = process.env.FRONTEND_URL || "") {
    const allowed_origins = parse_frontend_origins(frontend_url);

    return function cors_middleware(req, res, next) {
        const origin = req.headers.origin;
        const is_allowed_origin = Boolean(
            origin && allowed_origins.has(origin)
        );

        if (origin) {
            res.vary("Origin");
        }

        if (is_allowed_origin) {
            res.setHeader("Access-Control-Allow-Origin", origin);
            res.setHeader("Access-Control-Allow-Credentials", "true");
            res.setHeader(
                "Access-Control-Allow-Methods",
                [...ALLOWED_METHODS].join(", ")
            );
            res.setHeader(
                "Access-Control-Allow-Headers",
                [...ALLOWED_HEADERS].join(", ")
            );
            res.setHeader("Access-Control-Max-Age", "600");
        }

        if (req.method !== "OPTIONS") {
            return next();
        }

        // A browser preflight must have a configured Origin.
        if (!is_allowed_origin) {
            return res.status(403).end();
        }

        const requested_method = String(
            req.headers["access-control-request-method"] || ""
        ).toUpperCase();

        if (requested_method && !ALLOWED_METHODS.has(requested_method)) {
            return res.status(403).end();
        }

        const requested_headers = String(
            req.headers["access-control-request-headers"] || ""
        )
            .split(",")
            .map((header) => header.trim().toLowerCase())
            .filter(Boolean);

        if (requested_headers.some((header) => !ALLOWED_HEADERS.has(header))) {
            return res.status(403).end();
        }

        return res.status(204).end();
    };
}

module.exports = create_cors_middleware();
module.exports.create_cors_middleware = create_cors_middleware;
module.exports.parse_frontend_origins = parse_frontend_origins;

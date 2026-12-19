// Baseline HTTP hardening that needs no extra dependency.
//
// A Content-Security-Policy is deliberately NOT set here: the frontend loads
// Google Fonts and the Bunny video player, and a wrong policy would break
// the site. Add one once the exact list of origins is decided.

function security_headers(req, res, next) {
    res.setHeader("X-Content-Type-Options", "nosniff");
    // The site is never meant to be shown inside someone else's frame
    // (clickjacking on the checkout/result pages).
    res.setHeader("X-Frame-Options", "DENY");
    // The payment-result URL carries the merchant order id while it loads.
    res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
    res.setHeader("X-DNS-Prefetch-Control", "off");

    if (process.env.NODE_ENV === "production") {
        // No includeSubDomains: other subdomains of the same domain may still
        // be served over plain HTTP and would break.
        res.setHeader("Strict-Transport-Security", "max-age=15552000");
    }

    return next();
}

// Payment responses hold checkout links, order ids and payment state for one
// student. They must never be stored by a browser cache, a CDN or a proxy.
function no_store(req, res, next) {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Pragma", "no-cache");

    return next();
}

module.exports = { security_headers, no_store };

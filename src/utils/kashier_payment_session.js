function encode_kashier_merchant_redirect(redirect_url) {
    if (typeof redirect_url !== "string" || !redirect_url.trim()) {
        throw new TypeError("Kashier merchantRedirect must be a non-empty URL");
    }

    let parsed_url;

    try {
        parsed_url = new URL(redirect_url);
    } catch (error) {
        throw new TypeError("Kashier merchantRedirect must be a valid URL");
    }

    if (parsed_url.protocol !== "https:") {
        throw new TypeError("Kashier merchantRedirect must use HTTPS");
    }

    // URL serialisation safely percent-encodes spaces and non-ASCII URL
    // characters while preserving the URL structure. Do not use
    // encodeURIComponent here: it encodes the entire URL into a string such
    // as "https%3A%2F%2F...", which Kashier rejects as an invalid URL.
    return parsed_url.toString();
}

module.exports = {
    encode_kashier_merchant_redirect
};
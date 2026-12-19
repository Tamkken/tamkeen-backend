const crypto = require("node:crypto");

// Kashier's reference implementation builds the payload with the
// `query-string` package / C# Uri.EscapeDataString, i.e. strict RFC 3986
// percent-encoding. encodeURIComponent leaves  ! ' ( ) *  unescaped, so a
// value containing one of them would produce a different (invalid) HMAC.
function encode_signature_value(value) {
    return encodeURIComponent(String(value)).replace(
        /[!'()*]/g,
        (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`
    );
}

function create_kashier_signature_payload(data) {
    if (
        !data ||
        typeof data !== "object" ||
        Array.isArray(data) ||
        !Array.isArray(data.signatureKeys) ||
        data.signatureKeys.length === 0 ||
        data.signatureKeys.length > 50
    ) {
        return null;
    }

    if (
        !data.signatureKeys.every((key) =>
            typeof key === "string" && key.length > 0
        )
    ) {
        return null;
    }

    if (
        new Set(data.signatureKeys).size !==
        data.signatureKeys.length
    ) {
        return null;
    }

    const sorted_keys = [...data.signatureKeys].sort();

    const pairs = [];

    for (const key of sorted_keys) {
        // Never read inherited properties such as "__proto__" or "constructor".
        if (!Object.prototype.hasOwnProperty.call(data, key)) {
            // Kashier's reference code picks only the keys that exist. A key
            // that is listed but absent is skipped; any field the service
            // actually relies on is enforced separately through required_fields.
            continue;
        }

        const value = data[key];

        if (value === undefined) {
            continue;
        }

        // Nested objects/arrays are never part of a signed payload.
        if (typeof value === "object" && value !== null) {
            return null;
        }

        // `query-string` renders a null value as a bare key.
        pairs.push(
            value === null
                ? encode_signature_value(key)
                : `${key}=${encode_signature_value(value)}`
        );
    }

    if (pairs.length === 0) {
        return null;
    }

    return pairs.join("&");
}

function verify_kashier_webhook_signature(
    data,
    received_signature,
    required_fields = [
        "amount",
        "currency",
        "merchantOrderId",
        "status",
        "transactionId",
        "transactionResponseCode"
    ]
) {
    const payment_api_key = process.env.KASHIER_PAYMENT_API_KEY;

    if (
        !payment_api_key ||
        typeof received_signature !== "string" ||
        !/^[a-fA-F0-9]{64}$/.test(received_signature)
    ) {
        return false;
    }

    if (
        !Array.isArray(required_fields) ||
        !required_fields.every((field) =>
            typeof field === "string" &&
            data &&
            Array.isArray(data.signatureKeys) &&
            data.signatureKeys.includes(field) &&
            // A required field must be present and non-null, not only listed.
            Object.prototype.hasOwnProperty.call(data, field) &&
            data[field] !== null &&
            data[field] !== undefined
        )
    ) {
        return false;
    }

    const signature_payload =
        create_kashier_signature_payload(data);

    if (!signature_payload) {
        return false;
    }

    const expected_buffer = crypto
        .createHmac("sha256", payment_api_key)
        .update(signature_payload)
        .digest();

    const received_buffer = Buffer.from(received_signature, "hex");

    if (expected_buffer.length !== received_buffer.length) {
        return false;
    }

    return crypto.timingSafeEqual(expected_buffer, received_buffer);
}

module.exports = {
    encode_signature_value,
    create_kashier_signature_payload,
    verify_kashier_webhook_signature
};

const crypto = require("node:crypto");

function generate_bunny_upload_signature(library_id, api_key, expiration_time, video_id) {
    return crypto
        .createHash("sha256")
        .update(`${library_id}${api_key}${expiration_time}${video_id}`)
        .digest("hex");
}

function generate_bunny_embed_token(token_key, video_id, expiration_time) {
    return crypto
        .createHash("sha256")
        .update(`${token_key}${video_id}${expiration_time}`)
        .digest("hex");
}

module.exports = {
    generate_bunny_upload_signature,
    generate_bunny_embed_token
};

const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");

const {
    generate_bunny_upload_signature,
    generate_bunny_embed_token
} = require("../src/utils/bunny_stream_security");

test("Bunny TUS upload signature matches the documented SHA256 formula", () => {
    const library_id = "835264";
    const api_key = "server-only-test-key";
    const expiration_time = 1900000000;
    const video_id = "11111111-2222-4333-8444-555555555555";
    const expected = crypto.createHash("sha256")
        .update(`${library_id}${api_key}${expiration_time}${video_id}`)
        .digest("hex");

    assert.equal(
        generate_bunny_upload_signature(library_id, api_key, expiration_time, video_id),
        expected
    );
});

test("Bunny embed token matches the documented SHA256 formula", () => {
    const token_key = "separate-token-auth-key";
    const video_id = "11111111-2222-4333-8444-555555555555";
    const expiration_time = 1900000000;
    const expected = crypto.createHash("sha256")
        .update(`${token_key}${video_id}${expiration_time}`)
        .digest("hex");

    assert.equal(generate_bunny_embed_token(token_key, video_id, expiration_time), expected);
});

test("Bunny upload signatures are lowercase SHA256 hex", () => {
    assert.match(
        generate_bunny_upload_signature("835264", "test-key", 1900000000, "video-id"),
        /^[a-f0-9]{64}$/
    );
});

test("Bunny embed token changes when expiration changes", () => {
    const token_key = "test-key";
    const video_id = "video-id";
    assert.notEqual(
        generate_bunny_embed_token(token_key, video_id, 100),
        generate_bunny_embed_token(token_key, video_id, 101)
    );
});

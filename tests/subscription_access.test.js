const test = require("node:test");
const assert = require("node:assert/strict");

const {
    active_subscription_filter,
    calculate_subscription_expiry
} = require("../src/utils/subscription_access");

test("subscription access filter accepts lifetime and not-yet-expired subscriptions", () => {
    const now = new Date("2026-12-23T12:00:00.000Z");

    assert.deepEqual(
        active_subscription_filter("student-1", "course-1", now),
        {
            student: "student-1",
            course: "course-1",
            status: "active",
            $or: [
                { expires_at: null },
                { expires_at: { $gt: now } }
            ]
        }
    );
});

test("null or missing duration means lifetime access", () => {
    assert.equal(calculate_subscription_expiry(new Date(), null), null);
    assert.equal(calculate_subscription_expiry(new Date(), undefined), null);
});

test("subscription expiry is calculated from successful payment time", () => {
    const paid_at = new Date("2026-12-23T12:00:00.000Z");
    const expires_at = calculate_subscription_expiry(paid_at, 30);

    assert.equal(
        expires_at.toISOString(),
        "2027-01-22T12:00:00.000Z"
    );
});

test("invalid subscription durations are rejected", () => {
    for (const duration of [0, -1, 1.5, "30", 36501]) {
        assert.throws(() => calculate_subscription_expiry(new Date(), duration));
    }
});

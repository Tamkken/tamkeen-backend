const DAY_IN_MS = 24 * 60 * 60 * 1000;

// A subscription grants access while it is active and has not reached its
// expiry. Missing/null expires_at is treated as lifetime access so old rows
// keep working after this feature is deployed.
function active_subscription_filter(student_id, course_id, now = new Date()) {
    return {
        student: student_id,
        course: course_id,
        status: "active",
        $or: [
            { expires_at: null },
            { expires_at: { $gt: now } }
        ]
    };
}

function calculate_subscription_expiry(paid_at, access_duration_days) {
    if (access_duration_days === null || access_duration_days === undefined) {
        return null;
    }

    if (
        !Number.isSafeInteger(access_duration_days) ||
        access_duration_days < 1 ||
        access_duration_days > 36500
    ) {
        throw new Error("Invalid access duration stored on payment");
    }

    const start_time = paid_at instanceof Date
        ? paid_at.getTime()
        : new Date(paid_at || Date.now()).getTime();

    const expires_at = new Date(start_time + access_duration_days * DAY_IN_MS);

    if (!Number.isFinite(expires_at.getTime())) {
        throw new Error("Could not calculate subscription expiry date");
    }

    return expires_at;
}

module.exports = {
    active_subscription_filter,
    calculate_subscription_expiry
};

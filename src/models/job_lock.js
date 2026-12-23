const mongoose = require("mongoose");

// One row per background job (for example "payments_sweep"). It lets cron
// runs that overlap (a slow run + the next schedule, or a manual run while
// the scheduled one is active) take turns instead of working on the same
// payments at once. The row expires by its own locked_until time, so a run
// that crashes never blocks the job forever.
const job_lock_schema = new mongoose.Schema({
    _id: {
        type: String,
        trim: true,
        maxlength: 80
    },
    owner: {
        type: String,
        required: true,
        trim: true,
        maxlength: 200
    },
    locked_until: {
        type: Date,
        required: true
    },
    acquired_at: {
        type: Date,
        default: null
    }
}, {
    collection: "job_locks",
    versionKey: false
});

module.exports = mongoose.model("JobLock", job_lock_schema);

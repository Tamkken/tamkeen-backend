// A small lease lock on top of MongoDB.
//
//   acquire: succeeds when no row exists, or the existing lease has run out.
//   If someone else holds a live lease, the upsert tries to insert the same
//   _id and MongoDB answers E11000, which means "not acquired".
//
// The Model is passed in so the logic can be tested without a database.

async function acquire_job_lock(Model, name, owner, ttl_ms, now = new Date()) {
    try {
        const result = await Model.updateOne(
            { _id: name, locked_until: { $lte: now } },
            {
                $set: {
                    owner,
                    locked_until: new Date(now.getTime() + ttl_ms),
                    acquired_at: now
                }
            },
            { upsert: true }
        );

        return Boolean(
            result &&
            (result.upsertedCount > 0 || result.modifiedCount > 0)
        );
    } catch (error) {
        if (error && error.code === 11000) {
            return false;
        }

        throw error;
    }
}

// Releases only a lease that this owner still holds, so a run that was slow
// enough to lose its lease cannot free someone else's.
async function release_job_lock(Model, name, owner) {
    await Model.updateOne(
        { _id: name, owner },
        { $set: { locked_until: new Date(0) } }
    );
}

module.exports = { acquire_job_lock, release_job_lock };

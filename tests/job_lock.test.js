const test = require("node:test");
const assert = require("node:assert/strict");

const { acquire_job_lock, release_job_lock } = require("../src/utils/job_lock");

// Behaves like MongoDB for the one query shape the lock uses:
// updateOne({ _id, locked_until: { $lte: now } }, { $set }, { upsert: true }).
function create_lock_store() {
    const rows = new Map();

    return {
        rows,
        async updateOne(filter, update, options = {}) {
            const existing = rows.get(filter._id);

            if (existing) {
                const matches_owner = filter.owner === undefined || existing.owner === filter.owner;
                const matches_time = filter.locked_until === undefined ||
                    existing.locked_until <= filter.locked_until.$lte;

                if (matches_owner && matches_time) {
                    Object.assign(existing, update.$set);
                    return { matchedCount: 1, modifiedCount: 1, upsertedCount: 0 };
                }

                if (options.upsert) {
                    // The filter missed (live lease) so MongoDB tries to
                    // insert the same _id: duplicate key.
                    const error = new Error("E11000 duplicate key error");
                    error.code = 11000;
                    throw error;
                }

                return { matchedCount: 0, modifiedCount: 0, upsertedCount: 0 };
            }

            if (options.upsert) {
                rows.set(filter._id, { _id: filter._id, ...update.$set });
                return { matchedCount: 0, modifiedCount: 0, upsertedCount: 1 };
            }

            return { matchedCount: 0, modifiedCount: 0, upsertedCount: 0 };
        }
    };
}

test("the first run takes the lock and an overlapping run is refused", async () => {
    const store = create_lock_store();
    const now = new Date("2026-01-01T10:00:00Z");

    assert.equal(await acquire_job_lock(store, "payments_sweep", "run-1", 60000, now), true);
    assert.equal(await acquire_job_lock(store, "payments_sweep", "run-2", 60000, now), false);
    assert.equal(store.rows.get("payments_sweep").owner, "run-1");
});

test("an expired lease (crashed run) can be taken over", async () => {
    const store = create_lock_store();
    const start = new Date("2026-01-01T10:00:00Z");

    await acquire_job_lock(store, "payments_sweep", "run-1", 60000, start);

    const later = new Date(start.getTime() + 61000);

    assert.equal(await acquire_job_lock(store, "payments_sweep", "run-2", 60000, later), true);
    assert.equal(store.rows.get("payments_sweep").owner, "run-2");
});

test("releasing frees the lock, but only for the run that owns it", async () => {
    const store = create_lock_store();
    const now = new Date("2026-01-01T10:00:00Z");

    await acquire_job_lock(store, "payments_sweep", "run-1", 60000, now);

    // A different run (one that lost its lease earlier) must not free it.
    await release_job_lock(store, "payments_sweep", "someone-else");
    assert.equal(await acquire_job_lock(store, "payments_sweep", "run-2", 60000, now), false);

    await release_job_lock(store, "payments_sweep", "run-1");
    assert.equal(await acquire_job_lock(store, "payments_sweep", "run-2", 60000, now), true);
});

test("a database error other than a duplicate key is not hidden", async () => {
    const broken = {
        async updateOne() {
            throw new Error("connection lost");
        }
    };

    await assert.rejects(
        () => acquire_job_lock(broken, "payments_sweep", "run-1", 60000),
        /connection lost/
    );
});

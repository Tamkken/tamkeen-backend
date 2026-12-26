// Run ONCE, with the API stopped, before deploying the one-attempt rule.
//   node scripts/migrate_single_exam_attempt.js          (report only)
//   node scripts/migrate_single_exam_attempt.js --apply  (make the changes)
// Keeps the first submitted attempt (or the first attempt if none was
// submitted). The others are copied to exam_attempts_archive, then removed.
require("dotenv").config();

const mongoose = require("mongoose");

// The new unique index cannot be built while duplicates still exist.
mongoose.set("autoIndex", false);

const connect_DB = require("../src/config/db");
const ExamAttempt = require("../src/models/exam_attempt");

const OLD_INDEX_NAME = "one_active_attempt_per_student_exam";

async function migrate_single_exam_attempt() {
    const apply = process.argv.includes("--apply");

    try {
        await connect_DB();

        const groups = await ExamAttempt.aggregate([
            {
                $addFields: {
                    keep_priority: { $cond: [{ $eq: ["$status", "submitted"] }, 0, 1] }
                }
            },
            { $sort: { keep_priority: 1, createdAt: 1, _id: 1 } },
            {
                $group: {
                    _id: { student: "$student", exam: "$exam" },
                    attempt_ids: { $push: "$_id" }
                }
            },
            { $match: { "attempt_ids.1": { $exists: true } } }
        ]).allowDiskUse(true);

        const extra_ids = groups.flatMap((group) => group.attempt_ids.slice(1));
        console.log(`Extra attempts found: ${extra_ids.length}`);

        if (!apply) {
            console.log("Report only. Run again with --apply to make the changes.");
            return;
        }

        const archive = mongoose.connection.db.collection("exam_attempts_archive");

        for (const attempt_id of extra_ids) {
            const attempt = await ExamAttempt.collection.findOne({ _id: attempt_id });

            if (attempt) {
                await archive.replaceOne({ _id: attempt_id }, attempt, { upsert: true });
                await ExamAttempt.collection.deleteOne({ _id: attempt_id });
            }
        }

        try {
            await ExamAttempt.collection.dropIndex(OLD_INDEX_NAME);
        } catch (error) {
            // 26: collection does not exist, 27: index does not exist.
            if (error.code !== 26 && error.code !== 27) {
                throw error;
            }
        }

        await ExamAttempt.createIndexes();
        console.log("Migration completed successfully");
    } catch (error) {
        console.error("Migration failed:", error.message);
        process.exitCode = 1;
    } finally {
        await mongoose.disconnect();
    }
}

migrate_single_exam_attempt();

require("dotenv").config();

const mongoose = require("mongoose");

const connect_DB = require("../src/config/db");
const User = require("../src/models/user");

async function migrate_auth_tokens() {
    try {
        await connect_DB();

        // Invalidate all old access tokens and remove any old refresh-token data.
        const update_result = await User.updateMany(
            {},
            {
                $inc: {
                    token_version: 1
                },
                $unset: {
                    refresh_token_hash: 1,
                    refresh_token_expires_at: 1
                }
            }
        );

        await User.createIndexes();

        // The old authentication design stored sessions in this collection.
        let sessions_collection_dropped = false;

        try {
            sessions_collection_dropped = await mongoose.connection.db.dropCollection("usersessions");
        } catch (error) {
            if (error.code !== 26 && error.codeName !== "NamespaceNotFound") {
                throw error;
            }
        }

        console.log("Authentication migration completed successfully");
        console.log(`Updated users: ${update_result.modifiedCount}`);
        console.log(`Old usersessions collection dropped: ${sessions_collection_dropped}`);
        console.log("All users must login again to receive new tokens");
    } catch (error) {
        console.error("Authentication migration failed:", error.message);
        process.exitCode = 1;
    } finally {
        await mongoose.disconnect();
    }
}

migrate_auth_tokens();

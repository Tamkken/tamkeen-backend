require("dotenv").config();

const mongoose = require("mongoose");
const bcrypt = require("bcrypt");

const User = require("../src/models/user");

async function seed_admin() {
    const admin_name = process.env.ADMIN_NAME;
    const admin_email = process.env.ADMIN_EMAIL;
    const admin_password = process.env.ADMIN_PASSWORD;

    if (!admin_name || !admin_email || !admin_password) {
        throw new Error("ADMIN_NAME, ADMIN_EMAIL and ADMIN_PASSWORD are required");
    }

    if (!process.env.MONGO_URL) {
        throw new Error("MONGO_URL is required");
    }


    if (admin_password.length < 8 || Buffer.byteLength(admin_password, "utf8") > 72) {
        throw new Error("ADMIN_PASSWORD must be at least 8 characters and no more than 72 bytes");
    }

    await mongoose.connect(process.env.MONGO_URL);

    const existing_admin = await User.findOne({ role: "admin" });

    if (existing_admin) {
        console.log("An admin account already exists");
        return;
    }

    const normalized_email = admin_email.trim().toLowerCase();
    const existing_user = await User.findOne({ email: normalized_email });

    if (existing_user) {
        throw new Error("ADMIN_EMAIL is already used by another account");
    }

    const password_hash = await bcrypt.hash(admin_password, 12);

    const new_admin = new User({
        name: admin_name.trim(),
        email: normalized_email,
        password_hash,
        role: "admin",
        account_status: "active",
        approval_status: "not_required"
    });

    await new_admin.save();

    console.log("Admin account created successfully");
}

seed_admin()
    .catch((error) => {
        console.error("Failed to create admin account:", error.message);
        process.exitCode = 1;
    })
    .finally(async () => {
        await mongoose.disconnect();
    });

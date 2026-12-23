const express = require("express");
const { get_health } = require("../controllers/health.controller");

const router = express.Router();

router.get("/health", get_health);

module.exports = router;

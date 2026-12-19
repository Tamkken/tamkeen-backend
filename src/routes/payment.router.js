
const express = require("express");

const {
    create_payment,
    get_my_payments,
    get_my_payment,
    reconcile_my_payment,
    kashier_webhook,
    list_review_payments,
    resolve_payment_review,
    admin_reconcile_payment
} = require("../controllers/payment.controller");

const {
    validate_create_payment,
    validate_payment_id_param,
    validate_get_my_payments,
    validate_kashier_webhook,
    validate_resolve_review
} = require("../validators/payment.validator");

const {
    protect,
    authorize_roles
} = require("../middleware/auth.middleware");
const {
    payment_reconciliation_limiter,
    payment_creation_limiter,
    payment_webhook_limiter
} = require("../middleware/rate_limit.middleware");

const router = express.Router();

// Kashier calls this endpoint directly. Do not add protect() here.
router.post(
    "/kashier_webhook",
    payment_webhook_limiter,
    validate_kashier_webhook,
    kashier_webhook
);

router.post(
    "/create_payment",
    protect,
    authorize_roles("student"),
    payment_creation_limiter,
    validate_create_payment,
    create_payment
);

router.get(
    "/get_my_payments",
    protect,
    authorize_roles("student"),
    validate_get_my_payments,
    get_my_payments
);

router.post(
    "/reconcile/:id",
    protect,
    authorize_roles("student"),
    payment_reconciliation_limiter,
    validate_payment_id_param,
    reconcile_my_payment
);

router.get(
    "/get_my_payment/:id",
    protect,
    authorize_roles("student"),
    validate_payment_id_param,
    get_my_payment
);

// ---- Admin: payments that need a human decision -------------------------
// (duplicate purchase, partial refund, amount mismatch, stuck order...).
// These paths start with /admin so they can never collide with student ids.
router.get(
    "/admin/review_queue",
    protect,
    authorize_roles("admin"),
    validate_get_my_payments,
    list_review_payments
);

router.post(
    "/admin/:id/resolve_review",
    protect,
    authorize_roles("admin"),
    validate_payment_id_param,
    validate_resolve_review,
    resolve_payment_review
);

router.post(
    "/admin/:id/reconcile",
    protect,
    authorize_roles("admin"),
    payment_reconciliation_limiter,
    validate_payment_id_param,
    admin_reconcile_payment
);

module.exports = router;

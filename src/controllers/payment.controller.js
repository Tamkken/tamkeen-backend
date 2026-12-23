
const {
    create_payment_service,
    process_kashier_webhook_service,
    get_my_payments_service,
    get_my_payment_service,
    reconcile_my_payment_service,
    list_review_payments_service,
    resolve_payment_review_service,
    admin_reconcile_payment_service
} = require("../services/payment.service");

const create_payment = async (req, res, next) => {
    try {
        const payment_data = await create_payment_service(
            req.user._id,
            req.body.course_id
        );

        return res.status(payment_data.reused ? 200 : 201).json({
            success: true,
            message: payment_data.reused
                ? "Existing payment session retrieved successfully"
                : "Payment session created successfully",
            data: payment_data
        });
    } catch (error) {
        return next(error);
    }
};

const get_my_payments = async (req, res, next) => {
    try {
        const { page, limit } = req.pagination;

        const result = await get_my_payments_service(
            req.user._id,
            page,
            limit
        );

        return res.status(200).json({
            success: true,
            message: "Payments retrieved successfully",
            data: result
        });
    } catch (error) {
        return next(error);
    }
};

const get_my_payment = async (req, res, next) => {
    try {
        const payment = await get_my_payment_service(
            req.user._id,
            req.params.id
        );

        return res.status(200).json({
            success: true,
            message: "Payment retrieved successfully",
            data: payment
        });
    } catch (error) {
        return next(error);
    }
};

const reconcile_my_payment = async (req, res, next) => {
    try {
        const payment = await reconcile_my_payment_service(
            req.user._id,
            req.params.id
        );

        return res.status(200).json({
            success: true,
            message: "Payment reconciliation checked successfully",
            data: payment
        });
    } catch (error) {
        return next(error);
    }
};

const kashier_webhook = async (req, res, next) => {
    try {
        const signature = req.get("x-kashier-signature");

        const result = await process_kashier_webhook_service(
            req.body,
            signature
        );

        // 409 = "already processed" (Kashier stops retrying); 200 = handled or
        // deliberately ignored. Never send a body: Kashier expects it empty.
        if (result.duplicate) {
            return res.status(409).end();
        }

        return res.status(200).end();
    } catch (error) {
        // Kashier treats 409 as an acknowledged delivery. Always return an
        // empty body for this response so it does not retry a permanent conflict.
        if (error.statusCode === 409 || error.code === 11000) {
            return res.status(409).end();
        }

        return next(error);
    }
};

const list_review_payments = async (req, res, next) => {
    try {
        const { page, limit } = req.pagination;

        const result = await list_review_payments_service(page, limit);

        return res.status(200).json({
            success: true,
            message: "Payments waiting for review retrieved successfully",
            data: result
        });
    } catch (error) {
        return next(error);
    }
};

const resolve_payment_review = async (req, res, next) => {
    try {
        const payment = await resolve_payment_review_service(
            req.user._id,
            req.params.id,
            req.body.note
        );

        return res.status(200).json({
            success: true,
            message: "Payment review resolved successfully",
            data: payment
        });
    } catch (error) {
        return next(error);
    }
};

const admin_reconcile_payment = async (req, res, next) => {
    try {
        const payment = await admin_reconcile_payment_service(req.params.id);

        return res.status(200).json({
            success: true,
            message: "Payment reconciliation checked successfully",
            data: payment
        });
    } catch (error) {
        return next(error);
    }
};

module.exports = {
    list_review_payments,
    resolve_payment_review,
    admin_reconcile_payment,
    create_payment,
    get_my_payments,
    get_my_payment,
    reconcile_my_payment,
    kashier_webhook
};

function get_provider_transaction_status_result(
    webhook_status,
    provider_status
) {
    const normalized_webhook_status = String(
        webhook_status || ""
    ).toUpperCase();

    const normalized_provider_status = String(
        provider_status || ""
    ).toUpperCase();

    if (!normalized_webhook_status) {
        return "mismatch";
    }

    // Kashier can briefly report PENDING (or return a response without a
    // terminal status) while its signed webhook already carries a terminal
    // status. Do not make a terminal decision from that temporary state.
    if (!normalized_provider_status || normalized_provider_status === "PENDING") {
        return "pending";
    }

    if (
        normalized_webhook_status === "SUCCESS" &&
        ["SUCCESS", "APPROVED", "CAPTURED"].includes(
            normalized_provider_status
        )
    ) {
        return "confirmed";
    }

    if (
        normalized_webhook_status === "FAILURE" &&
        normalized_provider_status === "FAILURE"
    ) {
        return "confirmed";
    }

    return "mismatch";
}

module.exports = {
    get_provider_transaction_status_result
};

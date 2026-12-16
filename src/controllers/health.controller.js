const get_health = async (req, res, next) => {
    try {
        return res.status(200).json({
            success: true,
            message: "EduAI API is running",
            data: {
                status: "ok",
                timestamp: new Date().toISOString()
            }
        });
    } catch (error) {
        return next(error);
    }
};

module.exports = {
    get_health
};

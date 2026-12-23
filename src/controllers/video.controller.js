const {
    create_bunny_upload_session_service
} = require("../services/bunny_stream.service");

const create_video_upload = async (req, res, next) => {
    try {
        const upload_session = await create_bunny_upload_session_service(
            req.user._id,
            {
                course_id: req.body.course_id,
                title: req.body.title
            }
        );

        return res.status(201).json({
            success: true,
            message: "Bunny Stream upload session created successfully",
            data: upload_session
        });
    } catch (error) {
        return next(error);
    }
};

module.exports = { create_video_upload };

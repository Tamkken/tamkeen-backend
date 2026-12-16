
const Course = require("../models/course");
const VideoUpload = require("../models/video_upload");
const AppError = require("../utils/AppError");

const {
    generate_bunny_upload_signature,
    generate_bunny_embed_token
} = require("../utils/bunny_stream_security");

const BUNNY_API_BASE_URL = "https://video.bunnycdn.com/library";
const BUNNY_TUS_ENDPOINT = "https://video.bunnycdn.com/tusupload";
const BUNNY_EMBED_BASE_URL = "https://player.mediadelivery.net/embed";

const UPLOAD_SIGNATURE_TTL_SECONDS = 24 * 60 * 60;
const PLAYBACK_TOKEN_TTL_SECONDS = 4 * 60 * 60;
const BUNNY_REQUEST_TIMEOUT_MS = 20000;

// These are Get Video API statuses, not webhook statuses.
const BUNNY_VIDEO_STATUS = {
    0: "created",
    1: "uploaded",
    2: "processing",
    3: "transcoding",
    4: "finished",
    5: "error",
    6: "upload_failed",
    7: "jit_segmenting",
    8: "jit_playlists_created"
};

function get_bunny_config(require_token_key = false) {
    const library_id = String(
        process.env.BUNNY_STREAM_LIBRARY_ID || ""
    ).trim();

    const api_key = String(
        process.env.BUNNY_STREAM_API_KEY || ""
    ).trim();

    const token_key = String(
        process.env.BUNNY_STREAM_TOKEN_AUTH_KEY || ""
    ).trim();

    if (!/^\d+$/.test(library_id) || !api_key) {
        throw AppError(
            "Bunny Stream is not configured. Set BUNNY_STREAM_LIBRARY_ID and BUNNY_STREAM_API_KEY",
            503
        );
    }

    if (require_token_key && !token_key) {
        throw AppError(
            "Bunny Stream playback security is not configured. Set BUNNY_STREAM_TOKEN_AUTH_KEY",
            503
        );
    }

    return {
        library_id,
        api_key,
        token_key
    };
}

async function bunny_stream_api_request(endpoint, options = {}) {
    const { library_id, api_key } = get_bunny_config();

    const request_url =
        `${BUNNY_API_BASE_URL}/${library_id}${endpoint}`;

    let response;

    try {
        response = await fetch(request_url, {
            method: options.method || "GET",

            headers: {
                Accept: "application/json",
                AccessKey: api_key,

                ...(options.body
                    ? { "Content-Type": "application/json" }
                    : {})
            },

            ...(options.body
                ? { body: JSON.stringify(options.body) }
                : {}),

            signal: AbortSignal.timeout(
                BUNNY_REQUEST_TIMEOUT_MS
            )
        });
    } catch (error) {
        console.error("[BUNNY STREAM NETWORK ERROR]", {
            endpoint,
            reason:
                error.name === "TimeoutError"
                    ? "timeout"
                    : "network_error"
        });

        throw AppError(
            "Could not connect to Bunny Stream. Please try again",
            502
        );
    }

    const response_text = await response.text();

    let response_data = null;

    if (response_text) {
        try {
            response_data = JSON.parse(response_text);
        } catch {
            response_data = {
                message: response_text
            };
        }
    }

    if (!response.ok) {
        console.error("[BUNNY STREAM API ERROR]", {
            endpoint,
            status: response.status,
            message:
                response_data?.message ||
                "Provider request rejected"
        });

        if (response.status === 404) {
            throw AppError(
                "The Bunny Stream video asset was not found",
                404
            );
        }

        if (
            response.status === 401 ||
            response.status === 403
        ) {
            throw AppError(
                "Bunny Stream credentials or library permissions are invalid",
                502
            );
        }

        if (response.status === 429) {
            throw AppError(
                "Bunny Stream rate limit reached. Please try again shortly",
                503
            );
        }

        throw AppError(
            "Bunny Stream could not complete the request",
            502
        );
    }

    return response_data;
}

async function get_owned_course(course_id, teacher_id) {
    const course = await Course.findOne({
        _id: course_id,
        teacher: teacher_id
    })
        .select("_id title teacher")
        .lean();

    if (!course) {
        throw AppError(
            "Course not found or you do not have permission to manage it",
            404
        );
    }

    return course;
}

function normalize_video_title(title) {
    if (typeof title !== "string") {
        throw AppError("A valid video title is required", 400);
    }

    const normalized_title = title.trim();

    if (
        normalized_title.length < 2 ||
        normalized_title.length > 150
    ) {
        throw AppError(
            "Video title must be between 2 and 150 characters",
            400
        );
    }

    return normalized_title;
}

function is_valid_bunny_video_id(video_id) {
    return (
        typeof video_id === "string" &&
        /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(
            video_id
        )
    );
}

async function create_bunny_upload_session_service(
    teacher_id,
    upload_data
) {
    const title = normalize_video_title(upload_data.title);

    const course = await get_owned_course(
        upload_data.course_id,
        teacher_id
    );

    const {
        library_id,
        api_key
    } = get_bunny_config();

    const video = await bunny_stream_api_request("/videos", {
        method: "POST",

        body: {
            title
        }
    });

    const video_id = video && video.guid;

    if (!is_valid_bunny_video_id(video_id)) {
        throw AppError(
            "Bunny Stream did not return a valid video ID",
            502
        );
    }

    const expiration_time =
        Math.floor(Date.now() / 1000) +
        UPLOAD_SIGNATURE_TTL_SECONDS;

    const signature = generate_bunny_upload_signature(
        library_id,
        api_key,
        expiration_time,
        video_id
    );

    const initial_provider_status =
        Number.isInteger(Number(video.status)) &&
        video.status !== null &&
        video.status !== undefined
            ? Number(video.status)
            : 0;

    try {
        await VideoUpload.create({
            teacher: teacher_id,
            course: course._id,
            video_provider: "bunny_stream",
            video_asset_id: video_id,
            title,
            upload_status: "created",
            provider_status: initial_provider_status,
            upload_expires_at: new Date(
                expiration_time * 1000
            )
        });
    } catch (error) {
        // Delete the remote asset if its database record could not be saved.
        try {
            await bunny_stream_api_request(
                `/videos/${encodeURIComponent(video_id)}`,
                {
                    method: "DELETE"
                }
            );
        } catch (cleanup_error) {
            console.error(
                "[BUNNY STREAM CLEANUP ERROR]",
                {
                    video_id,
                    reason: cleanup_error.message
                }
            );
        }

        throw error;
    }

    return {
        video_id,
        library_id,
        title,
        upload_endpoint: BUNNY_TUS_ENDPOINT,
        expiration_time,
        signature
    };
}

async function get_bunny_video_details(video_id) {
    if (!is_valid_bunny_video_id(video_id)) {
        throw AppError("Invalid Bunny Stream video ID", 400);
    }

    const {
        library_id
    } = get_bunny_config();

    const video = await bunny_stream_api_request(
        `/videos/${encodeURIComponent(video_id)}`
    );

    if (
        !video ||
        String(video.guid || "") !== String(video_id)
    ) {
        throw AppError(
            "Bunny Stream returned an invalid video asset",
            502
        );
    }

    const returned_library_id =
        video.videoLibraryId !== undefined &&
        video.videoLibraryId !== null
            ? String(video.videoLibraryId)
            : video.libraryId !== undefined &&
                video.libraryId !== null
                ? String(video.libraryId)
                : library_id;

    if (returned_library_id !== library_id) {
        throw AppError(
            "The uploaded video belongs to a different Bunny Stream library",
            403
        );
    }

    return video;
}

function get_bunny_video_status(video) {
    const raw_status = video?.status;

    const parsed_status = Number(raw_status);

    const has_valid_status =
        raw_status !== null &&
        raw_status !== undefined &&
        raw_status !== "" &&
        Number.isInteger(parsed_status);

    const status = has_valid_status
        ? parsed_status
        : -1;

    const raw_storage_size = Number(video?.storageSize);

    const storage_size =
        Number.isFinite(raw_storage_size)
            ? Math.max(0, raw_storage_size)
            : 0;

    const raw_encode_progress = Number(
        video?.encodeProgress
    );

    const encode_progress =
        Number.isFinite(raw_encode_progress)
            ? Math.max(
                0,
                Math.min(100, raw_encode_progress)
            )
            : 0;

    const is_failed =
        status === 5 || status === 6;

    // Status 4 means finished.
    // Status 8 means JIT playlists are ready.
    const is_ready =
        status === 4 || status === 8;

    // The actual upload has completed once Bunny reports
    // uploaded, processing, transcoding, finished, or JIT states.
    const is_upload_finished = [
        1,
        2,
        3,
        4,
        7,
        8
    ].includes(status);

    return {
        status,
        status_label:
            BUNNY_VIDEO_STATUS[status] || "unknown",
        is_ready,
        is_failed,
        is_upload_finished,
        storage_size,
        encode_progress
    };
}

async function verify_bunny_upload_for_lesson(
    teacher_id,
    course_id,
    video_id
) {
    if (!is_valid_bunny_video_id(video_id)) {
        throw AppError("Invalid Bunny Stream video ID", 400);
    }

    const upload_record = await VideoUpload.findOne({
        teacher: teacher_id,
        course: course_id,
        video_provider: "bunny_stream",
        video_asset_id: video_id,

        upload_status: {
            $in: ["created", "uploaded"]
        },

        lesson: null
    })
        .select("_id uploaded_at")
        .lean();

    if (!upload_record) {
        throw AppError(
            "This Bunny video upload was not created by your account for this course, or it has already been attached",
            409
        );
    }

    const video = await get_bunny_video_details(video_id);

    const provider_status = get_bunny_video_status(video);

    if (provider_status.is_failed) {
        await VideoUpload.findOneAndUpdate(
            {
                _id: upload_record._id,
                lesson: null,

                upload_status: {
                    $in: ["created", "uploaded"]
                }
            },
            {
                $set: {
                    upload_status: "failed",
                    provider_status: provider_status.status
                }
            },
            {
                runValidators: true
            }
        );

        throw AppError(
            "Bunny Stream could not process this video upload",
            422
        );
    }

    if (!provider_status.is_upload_finished) {
        throw AppError(
            "Bunny Stream has not confirmed the complete video file yet. Please retry in a few seconds",
            409
        );
    }

    // Atomically update the record.
    // A concurrent request cannot overwrite an already attached upload.
    const updated_upload = await VideoUpload.findOneAndUpdate(
        {
            _id: upload_record._id,
            teacher: teacher_id,
            course: course_id,
            video_provider: "bunny_stream",
            video_asset_id: video_id,

            upload_status: {
                $in: ["created", "uploaded"]
            },

            lesson: null
        },
        {
            $set: {
                upload_status: "uploaded",
                provider_status: provider_status.status,
                storage_size: provider_status.storage_size,
                uploaded_at:
                    upload_record.uploaded_at || new Date()
            }
        },
        {
            returnDocument: "after",
            runValidators: true
        }
    );

    if (!updated_upload) {
        throw AppError(
            "This video upload has already been attached or is no longer available",
            409
        );
    }

    return updated_upload;
}

async function attach_bunny_upload_to_lesson(
    upload_record,
    lesson_id
) {
    if (!upload_record || !upload_record._id) {
        throw AppError(
            "Invalid Bunny upload record",
            400
        );
    }

    const attached_upload = await VideoUpload.findOneAndUpdate(
        {
            _id: upload_record._id,
            upload_status: "uploaded",
            lesson: null
        },
        {
            $set: {
                upload_status: "attached",
                lesson: lesson_id
            }
        },
        {
            returnDocument: "after",
            runValidators: true
        }
    ).lean();

    return attached_upload;
}

async function get_bunny_playback_embed_url(video_id) {
    if (!is_valid_bunny_video_id(video_id)) {
        throw AppError("Invalid Bunny Stream video ID", 400);
    }

    const {
        library_id,
        token_key
    } = get_bunny_config(true);

    const video = await get_bunny_video_details(video_id);

    const status = get_bunny_video_status(video);

    if (status.is_failed) {
        throw AppError(
            "This lesson video could not be processed. Please contact the teacher",
            422
        );
    }

    if (!status.is_ready) {
        throw AppError(
            "This lesson video is still being processed. Please try again shortly",
            409
        );
    }

    const expiration_time =
        Math.floor(Date.now() / 1000) +
        PLAYBACK_TOKEN_TTL_SECONDS;

    const token = generate_bunny_embed_token(
        token_key,
        video_id,
        expiration_time
    );

    const embed_url = new URL(
        `${BUNNY_EMBED_BASE_URL}/${library_id}/${encodeURIComponent(video_id)}`
    );

    embed_url.searchParams.set("token", token);
    embed_url.searchParams.set(
        "expires",
        String(expiration_time)
    );
    embed_url.searchParams.set("autoplay", "false");
    embed_url.searchParams.set("preload", "false");
    embed_url.searchParams.set("lang", "ar");

    return embed_url.toString();
}

module.exports = {
    create_bunny_upload_session_service,
    verify_bunny_upload_for_lesson,
    attach_bunny_upload_to_lesson,
    get_bunny_playback_embed_url,
    get_bunny_video_status
};

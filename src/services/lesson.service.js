
const Lesson = require("../models/lesson");
const Course = require("../models/course");
const Class = require("../models/class");
const User = require("../models/user");
const Subscription = require("../models/subscription");
const { active_subscription_filter } = require("../utils/subscription_access");

const {
    verify_bunny_upload_for_lesson,
    attach_bunny_upload_to_lesson,
    get_bunny_playback_embed_url
} = require("./bunny_stream.service");

const AppError = require("../utils/AppError");

function format_lesson(lesson_data, first_order) {
    const returned_lesson = lesson_data.toObject
        ? lesson_data.toObject()
        : { ...lesson_data };

    returned_lesson.is_free =
        first_order !== null && returned_lesson.order === first_order;

    delete returned_lesson.__v;

    return returned_lesson;
}

function is_duplicate_key_error(error) {
    return error && error.code === 11000;
}

function normalize_lesson_order(value) {
    let order = value;

    if (typeof value === "string" && /^\d+$/.test(value.trim())) {
        order = Number(value.trim());
    }

    if (
        !Number.isSafeInteger(order) ||
        order < 1
    ) {
        throw AppError(
            "Lesson order must be a positive safe integer",
            400
        );
    }

    return order;
}

async function get_first_active_lesson_order(course_id) {
    const first_lesson = await Lesson.findOne({
        course: course_id,
        is_archived: false
    })
        .sort({ order: 1, _id: 1 })
        .select("order")
        .lean();

    return first_lesson ? first_lesson.order : null;
}

async function ensure_active_approved_teacher(teacher_id) {
    const teacher = await User.findOne({
        _id: teacher_id,
        role: "teacher",
        account_status: "active",
        approval_status: "approved"
    })
        .select("_id")
        .lean();

    if (!teacher) {
        throw AppError(
            "An active and approved teacher account is required",
            403
        );
    }
}

async function get_teacher_course(course_id, teacher_id) {
    const course = await Course.findById(course_id)
        .select("_id teacher")
        .lean();

    if (!course) {
        throw AppError("Course not found", 404);
    }

    if (String(course.teacher) !== String(teacher_id)) {
        throw AppError(
            "You do not have permission to manage this course",
            403
        );
    }

    return course;
}

async function get_teacher_lesson(lesson_id, teacher_id) {
    const lesson = await Lesson.findById(lesson_id);

    if (!lesson) {
        throw AppError("Lesson not found", 404);
    }

    await get_teacher_course(lesson.course, teacher_id);

    return lesson;
}

async function ensure_teacher_can_manage_course(course_id, teacher_id) {
    const [, course] = await Promise.all([
        ensure_active_approved_teacher(teacher_id),
        get_teacher_course(course_id, teacher_id)
    ]);

    return course;
}

async function ensure_teacher_can_manage_lesson(lesson_id, teacher_id) {
    const [, lesson] = await Promise.all([
        ensure_active_approved_teacher(teacher_id),
        get_teacher_lesson(lesson_id, teacher_id)
    ]);

    return lesson;
}

async function get_active_subscription(student_id, course_id) {
    if (!student_id) {
        return null;
    }

    return Subscription.findOne(
        active_subscription_filter(student_id, course_id)
    )
        .select("_id")
        .lean();
}

async function ensure_public_course(course) {
    if (!course || !course.is_active) {
        throw AppError("Course not found", 404);
    }

    const [teacher, class_data] = await Promise.all([
        User.findOne({
            _id: course.teacher,
            role: "teacher",
            account_status: "active",
            approval_status: "approved"
        })
            .select("_id")
            .lean(),

        Class.findOne({
            _id: course.class,
            is_active: true,
            subjects: {
                $elemMatch: {
                    _id: course.subject_id,
                    is_active: true
                }
            }
        })
            .select("_id")
            .lean()
    ]);

    if (!teacher || !class_data) {
        throw AppError("Course not found", 404);
    }
}

async function create_lesson_service(teacher_id, lesson_data) {
    const order = normalize_lesson_order(lesson_data.order);

    const video_provider =
        typeof lesson_data.video_provider === "string"
            ? lesson_data.video_provider.trim().toLowerCase()
            : "";

    if (video_provider !== "bunny_stream") {
        throw AppError("Unsupported video provider", 400);
    }

    await ensure_teacher_can_manage_course(
        lesson_data.course_id,
        teacher_id
    );

    const video_asset_id =
        typeof lesson_data.video_asset_id === "string"
            ? lesson_data.video_asset_id.trim()
            : "";

    if (!video_asset_id) {
        throw AppError("A valid video asset ID is required", 400);
    }

    const video_upload = await verify_bunny_upload_for_lesson(
        teacher_id,
        lesson_data.course_id,
        video_asset_id
    );

    if (!video_upload) {
        throw AppError(
            "The uploaded video could not be verified for this course",
            400
        );
    }

    const new_lesson = new Lesson({
        course: lesson_data.course_id,
        title: lesson_data.title,
        description: lesson_data.description ?? "",
        order,
        video_provider,
        video_asset_id,
        is_archived: false
    });

    try {
        await new_lesson.save();
    } catch (error) {
        if (is_duplicate_key_error(error)) {
            throw AppError(
                "A lesson with this order already exists in the course",
                409
            );
        }

        throw error;
    }

    const attached_upload = await attach_bunny_upload_to_lesson(
        video_upload,
        new_lesson._id
    );

    if (!attached_upload) {
        await Lesson.deleteOne({
            _id: new_lesson._id
        });

        throw AppError(
            "This uploaded video has already been attached to another lesson",
            409
        );
    }

    const first_order = await get_first_active_lesson_order(
        lesson_data.course_id
    );

    return format_lesson(new_lesson, first_order);
}

async function get_my_course_lessons_service(teacher_id, course_id) {
    await ensure_teacher_can_manage_course(
        course_id,
        teacher_id
    );

    const lessons = await Lesson.find({
        course: course_id
    })
        .sort({ order: 1, _id: 1 })
        .lean();

    // The lessons are already sorted, so no additional query is needed.
    const first_active_lesson = lessons.find(
        (lesson) => !lesson.is_archived
    );

    const first_order = first_active_lesson
        ? first_active_lesson.order
        : null;

    return lessons.map((lesson) => {
        return format_lesson(lesson, first_order);
    });
}

async function get_my_lesson_service(teacher_id, lesson_id) {
    const lesson = await ensure_teacher_can_manage_lesson(
        lesson_id,
        teacher_id
    );

    const first_order = await get_first_active_lesson_order(
        lesson.course
    );

    return format_lesson(lesson, first_order);
}

async function update_lesson_service(
    teacher_id,
    lesson_id,
    lesson_data
) {
    const has_title = lesson_data.title !== undefined;
    const has_description = lesson_data.description !== undefined;

    if (!has_title && !has_description) {
        throw AppError(
            "Provide at least one field to update",
            400
        );
    }

    const lesson = await ensure_teacher_can_manage_lesson(
        lesson_id,
        teacher_id
    );

    if (has_title) {
        lesson.title = lesson_data.title;
    }

    if (has_description) {
        lesson.description = lesson_data.description;
    }

    await lesson.save();

    const first_order = await get_first_active_lesson_order(
        lesson.course
    );

    return format_lesson(lesson, first_order);
}

async function update_lesson_order_service(
    teacher_id,
    lesson_id,
    new_order
) {
    const order = normalize_lesson_order(new_order);

    const lesson = await ensure_teacher_can_manage_lesson(
        lesson_id,
        teacher_id
    );

    if (lesson.order === order) {
        const first_order = await get_first_active_lesson_order(
            lesson.course
        );

        return format_lesson(lesson, first_order);
    }

    lesson.order = order;

    try {
        await lesson.save();
    } catch (error) {
        if (is_duplicate_key_error(error)) {
            throw AppError(
                "This order is already used by another lesson in the course",
                409
            );
        }

        throw error;
    }

    const first_order = await get_first_active_lesson_order(
        lesson.course
    );

    return format_lesson(lesson, first_order);
}

async function update_lesson_archive_status_service(
    teacher_id,
    lesson_id,
    current_status,
    new_status
) {
    const lesson = await ensure_teacher_can_manage_lesson(
        lesson_id,
        teacher_id
    );

    if (new_status === true) {
        const first_lesson = await Lesson.findOne({
            course: lesson.course,
            is_archived: false
        })
            .sort({ order: 1, _id: 1 })
            .select("_id")
            .lean();

        if (
            first_lesson &&
            String(first_lesson._id) === String(lesson._id)
        ) {
            throw AppError(
                "The first lesson is the free preview. Change its order before archiving it",
                409
            );
        }
    }

    const updated_lesson = await Lesson.findOneAndUpdate(
        {
            _id: lesson_id,
            course: lesson.course,
            is_archived: current_status
        },
        {
            $set: {
                is_archived: new_status
            }
        },
        {
            returnDocument: "after",
            runValidators: true
        }
    );

    if (!updated_lesson) {
        throw AppError(
            `Lesson is already ${new_status ? "archived" : "active"}`,
            409
        );
    }

    const first_order = await get_first_active_lesson_order(
        lesson.course
    );

    return format_lesson(updated_lesson, first_order);
}

async function archive_lesson_service(teacher_id, lesson_id) {
    return update_lesson_archive_status_service(
        teacher_id,
        lesson_id,
        false,
        true
    );
}

async function restore_lesson_service(teacher_id, lesson_id) {
    return update_lesson_archive_status_service(
        teacher_id,
        lesson_id,
        true,
        false
    );
}

async function get_course_lessons_service(course_id, student) {
    const subscription_promise =
        student && student.role === "student"
            ? get_active_subscription(student._id, course_id)
            : Promise.resolve(null);

    const [course, subscription] = await Promise.all([
        Course.findById(course_id)
            .select("_id teacher class subject_id is_active")
            .lean(),

        subscription_promise
    ]);

    if (!course) {
        throw AppError("Course not found", 404);
    }

    const has_subscription = Boolean(subscription);

    // Existing subscribers retain access if the course or teacher is deactivated.
    if (!has_subscription) {
        await ensure_public_course(course);
    }

    const lessons = await Lesson.find({
        course: course_id,
        is_archived: false
    })
        .select("title description order createdAt")
        .sort({ order: 1, _id: 1 })
        .lean();

    // The first item is already the first active lesson.
    const first_order = lessons.length > 0
        ? lessons[0].order
        : null;

    return lessons.map((lesson) => {
        const is_free =
            first_order !== null && lesson.order === first_order;

        return {
            _id: lesson._id,
            title: lesson.title,
            description: lesson.description,
            order: lesson.order,
            createdAt: lesson.createdAt,
            is_free,
            can_watch: is_free || has_subscription
        };
    });
}

async function get_lesson_playback_service(lesson_id, student) {
    const lesson = await Lesson.findOne({
        _id: lesson_id,
        is_archived: false
    })
        .select("course title order video_provider video_asset_id")
        .lean();

    if (!lesson) {
        throw AppError("Lesson not found", 404);
    }

    const subscription_promise =
        student && student.role === "student"
            ? get_active_subscription(student._id, lesson.course)
            : Promise.resolve(null);

    // These three reads are independent.
    const [course, first_order, subscription] = await Promise.all([
        Course.findById(lesson.course)
            .select("_id teacher class subject_id is_active")
            .lean(),

        get_first_active_lesson_order(lesson.course),

        subscription_promise
    ]);

    if (!course) {
        throw AppError("Course not found", 404);
    }

    const is_free =
        first_order !== null && lesson.order === first_order;

    const has_subscription = Boolean(subscription);

    if (!is_free && !student) {
        throw AppError(
            "Please login to access this lesson",
            401
        );
    }

    if (!is_free && student.role !== "student") {
        throw AppError(
            "Only students can access paid lessons",
            403
        );
    }

    if (!is_free && !has_subscription) {
        throw AppError(
            "You need an active subscription to watch this lesson",
            403
        );
    }

    // Subscribers retain access to their purchased course.
    if (!has_subscription) {
        await ensure_public_course(course);
    }

    const playback_data = {
        lesson_id: lesson._id,
        title: lesson.title,
        is_free,
        video_provider: lesson.video_provider,
        video_asset_id: lesson.video_asset_id
    };

    if (lesson.video_provider === "bunny_stream") {
        playback_data.embed_url = await get_bunny_playback_embed_url(
            lesson.video_asset_id
        );

        playback_data.playback_expires_in = 4 * 60 * 60;
    } else {
        throw AppError("Unsupported video provider", 400);
    }

    return playback_data;
}

module.exports = {
    create_lesson_service,
    get_my_course_lessons_service,
    get_my_lesson_service,
    update_lesson_service,
    update_lesson_order_service,
    archive_lesson_service,
    restore_lesson_service,
    get_course_lessons_service,
    get_lesson_playback_service
};

const Exam = require("../models/exam");
const Lesson = require("../models/lesson");
const Course = require("../models/course");
const User = require("../models/user");
const Subscription = require("../models/subscription");
const { active_subscription_filter } = require("../utils/subscription_access");
const {
    format_exam_for_staff,
    sanitize_exam_for_student
} = require("../utils/exam_response");
const AppError = require("../utils/AppError");

const MAX_PAGE_LIMIT = 100;

function normalize_pagination(page, limit) {
    const normalized_page = typeof page === "string" && page.trim() !== ""
        ? Number(page)
        : page;

    const normalized_limit = typeof limit === "string" && limit.trim() !== ""
        ? Number(limit)
        : limit;

    if (
        !Number.isSafeInteger(normalized_page) ||
        normalized_page < 1 ||
        !Number.isSafeInteger(normalized_limit) ||
        normalized_limit < 1 ||
        normalized_limit > MAX_PAGE_LIMIT ||
        !Number.isSafeInteger((normalized_page - 1) * normalized_limit)
    ) {
        throw AppError(
            `Page must be positive and limit must be between 1 and ${MAX_PAGE_LIMIT}`,
            400
        );
    }

    return {
        page: normalized_page,
        limit: normalized_limit
    };
}

function format_pagination_result(page, limit, total_exams, exams) {
    return {
        exams,
        pagination: {
            current_page: page,
            limit,
            total_exams,
            total_pages: Math.ceil(total_exams / limit)
        }
    };
}

function require_approved_teacher(user) {
    if (
        !user ||
        user.role !== "teacher" ||
        user.account_status !== "active" ||
        user.approval_status !== "approved"
    ) {
        throw AppError("An active and approved teacher account is required", 403);
    }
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
        throw AppError("An active and approved teacher account is required", 403);
    }
}

async function ensure_teacher_owns_course(course_id, teacher_id) {
    const course = await Course.findById(course_id)
        .select("_id teacher")
        .lean();

    if (!course) {
        throw AppError("Course not found", 404);
    }

    if (String(course.teacher) !== String(teacher_id)) {
        throw AppError("You do not have permission to access this course exam", 403);
    }

    return course;
}

async function ensure_student_has_active_subscription(student_id, course_id) {
    const subscription = await Subscription.findOne(
        active_subscription_filter(student_id, course_id)
    )
        .select("_id")
        .lean();

    if (!subscription) {
        throw AppError(
            "You need an active subscription to access this exam",
            403
        );
    }

    return subscription;
}

async function get_exam_service(exam_id, user) {
    const exam = await Exam.findById(exam_id).lean();

    if (!exam) {
        throw AppError("Exam not found", 404);
    }

    if (user.role === "student") {
        if (!exam.is_published) {
            throw AppError("Exam not found", 404);
        }

        const lesson = await Lesson.findOne({
            _id: exam.lesson,
            is_archived: false
        })
            .select("_id course")
            .lean();

        if (!lesson || String(lesson.course) !== String(exam.course)) {
            throw AppError("Exam not found", 404);
        }

        // Use the exact same subscription rule as paid lesson playback.
        await ensure_student_has_active_subscription(user._id, exam.course);

        return sanitize_exam_for_student(exam);
    }

    if (user.role === "teacher") {
        require_approved_teacher(user);
        await ensure_teacher_owns_course(exam.course, user._id);

        if (String(exam.teacher) !== String(user._id)) {
            throw AppError("You do not have permission to access this exam", 403);
        }

        return format_exam_for_staff(exam);
    }

    if (user.role === "admin") {
        return format_exam_for_staff(exam);
    }

    throw AppError("You do not have permission to access this exam", 403);
}

async function get_lesson_exams_service(lesson_id, user, page = 1, limit = 20) {
    const pagination = normalize_pagination(page, limit);

    const lesson = await Lesson.findById(lesson_id)
        .select("_id course is_archived")
        .lean();

    if (!lesson) {
        throw AppError("Lesson not found", 404);
    }

    const exam_filters = {
        lesson: lesson._id,
        course: lesson.course
    };

    if (user.role === "student") {
        if (lesson.is_archived) {
            throw AppError("Lesson not found", 404);
        }

        await ensure_student_has_active_subscription(user._id, lesson.course);
        exam_filters.is_published = true;
    } else if (user.role === "teacher") {
        require_approved_teacher(user);
        await ensure_teacher_owns_course(lesson.course, user._id);
    } else if (user.role !== "admin") {
        throw AppError("You do not have permission to access these exams", 403);
    }

    const skip = (pagination.page - 1) * pagination.limit;

    const [exams, total_exams] = await Promise.all([
        Exam.find(exam_filters)
            .sort({ createdAt: -1, _id: -1 })
            .skip(skip)
            .limit(pagination.limit)
            .lean(),

        Exam.countDocuments(exam_filters)
    ]);

    const returned_exams = user.role === "student"
        ? exams.map(sanitize_exam_for_student)
        : exams.map(format_exam_for_staff);

    return format_pagination_result(
        pagination.page,
        pagination.limit,
        total_exams,
        returned_exams
    );
}

async function get_my_exams_service(teacher_id, page = 1, limit = 20) {
    const pagination = normalize_pagination(page, limit);
    const exam_filters = {
        teacher: teacher_id
    };
    const skip = (pagination.page - 1) * pagination.limit;

    const [exams, total_exams] = await Promise.all([
        Exam.find(exam_filters)
            .sort({ createdAt: -1, _id: -1 })
            .skip(skip)
            .limit(pagination.limit)
            .lean(),

        Exam.countDocuments(exam_filters)
    ]);

    return format_pagination_result(
        pagination.page,
        pagination.limit,
        total_exams,
        exams.map(format_exam_for_staff)
    );
}

async function get_admin_exams_service(filters = {}) {
    const pagination = normalize_pagination(filters.page ?? 1, filters.limit ?? 20);
    const exam_filters = {};

    if (filters.teacher_id) {
        exam_filters.teacher = filters.teacher_id;
    }

    if (filters.course_id) {
        exam_filters.course = filters.course_id;
    }

    if (filters.lesson_id) {
        exam_filters.lesson = filters.lesson_id;
    }

    if (filters.is_published !== undefined) {
        exam_filters.is_published = filters.is_published;
    }

    const skip = (pagination.page - 1) * pagination.limit;

    const [exams, total_exams] = await Promise.all([
        Exam.find(exam_filters)
            .sort({ createdAt: -1, _id: -1 })
            .skip(skip)
            .limit(pagination.limit)
            .lean(),

        Exam.countDocuments(exam_filters)
    ]);

    return format_pagination_result(
        pagination.page,
        pagination.limit,
        total_exams,
        exams.map(format_exam_for_staff)
    );
}

function is_duplicate_exam_for_lesson_error(error) {
    return Boolean(
        error &&
        error.code === 11000 &&
        (
            error.keyPattern?.lesson === 1 ||
            error.keyValue?.lesson !== undefined ||
            String(error.message || "").includes("unique_exam_per_lesson")
        )
    );
}

async function create_exam_service(teacher_id, exam_data) {
    await ensure_active_approved_teacher(teacher_id);

    const lesson = await Lesson.findById(exam_data.lesson_id)
        .select("_id course is_archived")
        .lean();

    if (!lesson) {
        throw AppError("Lesson not found", 404);
    }

    if (lesson.is_archived) {
        throw AppError("Cannot create an exam for an archived lesson", 409);
    }

    const course = await ensure_teacher_owns_course(lesson.course, teacher_id);

    // Friendly early check. The unique MongoDB index below is still required
    // because two create requests can pass this check at the same time.
    const existing_exam = await Exam.findOne({ lesson: lesson._id })
        .select("_id")
        .lean();

    if (existing_exam) {
        throw AppError("An exam already exists for this lesson", 409);
    }

    const questions = exam_data.questions.map((question) => ({
        type: question.type,
        question_text: question.question_text,
        options: question.type === "multiple_choice"
            ? question.options
            : [],
        correct_answer: question.correct_answer,
        points: question.points
    }));

    const total_points = questions.reduce(
        (total, question) => total + question.points,
        0
    );

    const new_exam = new Exam({
        teacher: teacher_id,
        course: course._id,
        lesson: lesson._id,
        title: exam_data.title,
        description: exam_data.description,
        duration_minutes: exam_data.duration_minutes,
        questions,
        total_points,
        is_published: true
    });

    try {
        await new_exam.save();
    } catch (error) {
        // A concurrent request may have created the lesson exam after the
        // early check. Translate that unique-index conflict into a clear 409.
        if (is_duplicate_exam_for_lesson_error(error)) {
            throw AppError("An exam already exists for this lesson", 409);
        }

        throw error;
    }

    return new_exam;
}

module.exports = {
    create_exam_service,
    get_exam_service,
    get_lesson_exams_service,
    get_my_exams_service,
    get_admin_exams_service
};

const mongoose = require("mongoose");
const Exam = require("../models/exam");
const ExamAttempt = require("../models/exam_attempt");
const Lesson = require("../models/lesson");
const Subscription = require("../models/subscription");
const { active_subscription_filter } = require("../utils/subscription_access");
const { sanitize_exam_for_student } = require("../utils/exam_response");
const { grade_exam_answers } = require("../utils/exam_grading");
const { build_question_review } = require("../utils/exam_review");
const AppError = require("../utils/AppError");

// A short transport grace handles normal network latency at the deadline.
// The browser cannot extend the server-stored expires_at value.
const SUBMISSION_GRACE_MS = 30 * 1000;

async function get_accessible_student_exam(exam_id, student_id) {
    const exam = await Exam.findById(exam_id).lean();

    if (!exam || !exam.is_published) {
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

    const subscription = await Subscription.findOne(
        active_subscription_filter(student_id, exam.course)
    )
        .select("_id")
        .lean();

    if (!subscription) {
        throw AppError("An active course subscription is required to take this exam", 403);
    }

    return exam;
}

function format_active_attempt(attempt, exam, now = new Date()) {
    const remaining_seconds = Math.max(
        0,
        Math.ceil((new Date(attempt.expires_at).getTime() - now.getTime()) / 1000)
    );

    return {
        attempt_id: String(attempt._id),
        exam_id: String(exam._id),
        status: attempt.status,
        started_at: attempt.started_at,
        expires_at: attempt.expires_at,
        remaining_seconds,
        exam: sanitize_exam_for_student(exam)
    };
}

function format_attempt_result(attempt, exam) {
    const total_points = Number(attempt.total_points || exam?.total_points || 0);
    const score = Number(attempt.score || 0);

    return {
        attempt_id: String(attempt._id),
        exam_id: String(attempt.exam),
        exam_title: exam?.title || "الامتحان",
        status: attempt.status,
        score,
        total_points,
        percentage: total_points > 0
            ? Math.round((score / total_points) * 10000) / 100
            : 0,
        correct_answers_count: Number(attempt.correct_answers_count || 0),
        question_count: Number(exam?.questions?.length || 0),
        started_at: attempt.started_at,
        submitted_at: attempt.submitted_at
    };
}

async function expire_attempt_if_needed(attempt, now = new Date()) {
    const deadline = new Date(attempt.expires_at).getTime();

    if (now.getTime() <= deadline + SUBMISSION_GRACE_MS) {
        return false;
    }

    const update_result = await ExamAttempt.updateOne(
        { _id: attempt._id, status: "in_progress" },
        { $set: { status: "expired" } }
    );

    if (update_result.modifiedCount === 1) {
        attempt.status = "expired";
        return true;
    }

    // A concurrent submit may have completed while this request was checking
    // the deadline. Do not overwrite that submitted state as expired.
    return false;
}

async function get_active_exam_attempt_service(exam_id, student_id) {
    const exam = await get_accessible_student_exam(exam_id, student_id);
    const attempt = await ExamAttempt.findOne({
        student: student_id,
        exam: exam._id,
        status: "in_progress"
    }).lean();

    if (!attempt) {
        return null;
    }

    const expired = await expire_attempt_if_needed(attempt);

    if (expired) {
        return null;
    }

    const active_attempt = await ExamAttempt.findOne({
        _id: attempt._id,
        student: student_id,
        status: "in_progress"
    }).lean();

    return active_attempt
        ? format_active_attempt(active_attempt, exam)
        : null;
}

// The student has one attempt only: resume it while it is still running,
// otherwise refuse to start again.
async function resume_attempt_or_reject(attempt, exam, now) {
    if (
        attempt.status === "in_progress" &&
        !(await expire_attempt_if_needed(attempt, now))
    ) {
        // Re-read: a concurrent submit may have finished in the meantime.
        const active_attempt = await ExamAttempt.findOne({
            _id: attempt._id,
            status: "in_progress"
        }).lean();

        if (active_attempt) {
            return format_active_attempt(active_attempt, exam, now);
        }
    }

    throw AppError("You have already taken this exam", 409);
}

async function start_exam_service(exam_id, student_id) {
    const exam = await get_accessible_student_exam(exam_id, student_id);
    const now = new Date();
    const attempt_filter = { student: student_id, exam: exam._id };

    const existing_attempt = await ExamAttempt.findOne(attempt_filter).lean();

    if (existing_attempt) {
        return resume_attempt_or_reject(existing_attempt, exam, now);
    }

    const attempt = new ExamAttempt({
        student: student_id,
        exam: exam._id,
        course: exam.course,
        lesson: exam.lesson,
        answers: [],
        score: 0,
        total_points: exam.total_points,
        started_at: now,
        expires_at: new Date(now.getTime() + exam.duration_minutes * 60 * 1000),
        status: "in_progress"
    });

    try {
        await attempt.save();
        return format_active_attempt(attempt.toObject(), exam, now);
    } catch (error) {
        // Another request created the attempt first; the unique index stopped us.
        if (error.code === 11000) {
            const saved_attempt = await ExamAttempt.findOne(attempt_filter).lean();

            if (saved_attempt) {
                return resume_attempt_or_reject(saved_attempt, exam, now);
            }
        }

        throw error;
    }
}

async function get_exam_attempt_review_service(exam_id, student_id) {
    const exam = await get_accessible_student_exam(exam_id, student_id);
    const attempt_filter = { student: student_id, exam: exam._id };

    let attempt = await ExamAttempt.findOne(attempt_filter).lean();

    if (attempt?.status === "in_progress") {
        await expire_attempt_if_needed(attempt);
        attempt = await ExamAttempt.findOne(attempt_filter).lean();
    }

    if (!attempt) {
        throw AppError("Exam attempt not found", 404);
    }

    // Answer keys are only revealed once the attempt can no longer change.
    if (attempt.status === "in_progress") {
        throw AppError("Finish the exam before reviewing your answers", 409);
    }

    return {
        ...format_attempt_result(attempt, exam),
        ...build_question_review(exam.questions, attempt.answers)
    };
}

async function submit_exam_service(attempt_id, student_id, submitted_answers) {
    if (!mongoose.isValidObjectId(attempt_id)) {
        throw AppError("Invalid attempt ID", 400);
    }

    let attempt = await ExamAttempt.findOne({
        _id: attempt_id,
        student: student_id
    });

    if (!attempt) {
        throw AppError("Exam attempt not found", 404);
    }

    const exam = await get_accessible_student_exam(attempt.exam, student_id);

    if (attempt.status === "submitted") {
        return format_attempt_result(attempt.toObject(), exam);
    }

    if (attempt.status !== "in_progress") {
        throw AppError("This exam attempt has expired", 409);
    }

    const now = new Date();
    if (await expire_attempt_if_needed(attempt, now)) {
        throw AppError("Exam time has expired. This attempt can no longer be submitted", 409);
    }

    if (!Array.isArray(submitted_answers) || submitted_answers.length > exam.questions.length) {
        throw AppError("Submitted answers are invalid", 400);
    }

    const graded = grade_exam_answers(exam.questions, submitted_answers);

    // Claim the in-progress attempt atomically. If two submit requests arrive
    // together, only the first one can write a score; later requests receive
    // the already-saved result instead of replacing it.
    const submitted_attempt = await ExamAttempt.findOneAndUpdate(
        {
            _id: attempt._id,
            student: student_id,
            status: "in_progress"
        },
        {
            $set: {
                answers: graded.answers,
                score: graded.score,
                correct_answers_count: graded.correct_answers_count,
                status: "submitted",
                submitted_at: now
            }
        },
        {
            new: true,
            runValidators: true
        }
    ).lean();

    if (!submitted_attempt) {
        const latest_attempt = await ExamAttempt.findOne({
            _id: attempt._id,
            student: student_id
        }).lean();

        if (latest_attempt?.status === "submitted") {
            return format_attempt_result(latest_attempt, exam);
        }

        throw AppError("This exam attempt is no longer active", 409);
    }

    return format_attempt_result(submitted_attempt, exam);
}

module.exports = {
    get_active_exam_attempt_service,
    start_exam_service,
    submit_exam_service,
    get_exam_attempt_review_service,
    grade_exam_answers
};

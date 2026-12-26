const Exam = require("../models/exam");
const ExamAttempt = require("../models/exam_attempt");
const Course = require("../models/course");
const { build_question_review } = require("../utils/exam_review");
const AppError = require("../utils/AppError");

// Same transport grace used when a student submits (exam_attempt.service).
const SUBMISSION_GRACE_MS = 30 * 1000;

// A teacher may only read results of an exam they created in a course they own.
async function get_owned_exam(exam_id, teacher_id) {
    const exam = await Exam.findById(exam_id).lean();

    if (!exam) {
        throw AppError("Exam not found", 404);
    }

    const owns_course = await Course.exists({ _id: exam.course, teacher: teacher_id });

    if (!owns_course || String(exam.teacher) !== String(teacher_id)) {
        throw AppError("You do not have permission to access this exam", 403);
    }

    return exam;
}

// Attempts whose time ran out are only marked when touched, so mark them now.
async function expire_overdue_attempts(filter) {
    await ExamAttempt.updateMany(
        {
            ...filter,
            status: "in_progress",
            expires_at: { $lt: new Date(Date.now() - SUBMISSION_GRACE_MS) }
        },
        { $set: { status: "expired" } }
    );
}

function format_result(attempt) {
    const score = Number(attempt.score || 0);
    const total_points = Number(attempt.total_points || 0);

    return {
        attempt_id: String(attempt._id),
        // null if the student account no longer exists.
        student: attempt.student
            ? {
                _id: String(attempt.student._id),
                name: attempt.student.name,
                email: attempt.student.email
            }
            : null,
        status: attempt.status,
        score,
        total_points,
        percentage: total_points > 0
            ? Math.round((score / total_points) * 10000) / 100
            : 0,
        correct_answers_count: Number(attempt.correct_answers_count || 0),
        started_at: attempt.started_at,
        submitted_at: attempt.submitted_at
    };
}

async function get_exam_results_service(exam_id, teacher_id, { page, limit }) {
    const exam = await get_owned_exam(exam_id, teacher_id);
    const filter = { exam: exam._id };

    await expire_overdue_attempts(filter);

    const [attempts, total_attempts, [stats]] = await Promise.all([
        ExamAttempt.find(filter)
            .sort({ submitted_at: -1, _id: -1 })
            .skip((page - 1) * limit)
            .limit(limit)
            .populate("student", "name email")
            .lean(),
        ExamAttempt.countDocuments(filter),
        ExamAttempt.aggregate([
            { $match: { exam: exam._id, status: "submitted" } },
            {
                $group: {
                    _id: null,
                    submitted_count: { $sum: 1 },
                    average_score: { $avg: "$score" },
                    highest_score: { $max: "$score" },
                    lowest_score: { $min: "$score" }
                }
            }
        ])
    ]);

    return {
        exam: {
            _id: String(exam._id),
            title: exam.title,
            total_points: exam.total_points,
            question_count: exam.questions.length
        },
        stats: {
            submitted_count: stats?.submitted_count || 0,
            average_score: Math.round((stats?.average_score || 0) * 100) / 100,
            highest_score: stats?.highest_score || 0,
            lowest_score: stats?.lowest_score || 0
        },
        results: attempts.map(format_result),
        pagination: {
            current_page: page,
            limit,
            total_attempts,
            total_pages: Math.ceil(total_attempts / limit)
        }
    };
}

async function get_student_attempt_service(attempt_id, teacher_id) {
    await expire_overdue_attempts({ _id: attempt_id });

    const attempt = await ExamAttempt.findById(attempt_id)
        .populate("student", "name email")
        .lean();

    if (!attempt) {
        throw AppError("Exam attempt not found", 404);
    }

    const exam = await get_owned_exam(attempt.exam, teacher_id);

    if (attempt.status === "in_progress") {
        throw AppError("The student has not finished this exam yet", 409);
    }

    return {
        ...format_result(attempt),
        exam_id: String(exam._id),
        exam_title: exam.title,
        ...build_question_review(exam.questions, attempt.answers)
    };
}

module.exports = {
    get_exam_results_service,
    get_student_attempt_service
};

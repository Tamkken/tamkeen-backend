const mongoose = require("mongoose");
const Exam = require("../models/exam");
const Lesson = require("../models/lesson");
const Course = require("../models/course");
const User = require("../models/user");
const AppError = require("../utils/AppError");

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

async function ensure_teacher_can_manage_lesson(lesson_id, teacher_id) {
    if (!mongoose.isObjectIdOrHexString(lesson_id)) {
        throw AppError("Invalid lesson ID", 400);
    }

    const [, lesson] = await Promise.all([
        ensure_active_approved_teacher(teacher_id),
        Lesson.findById(lesson_id)
            .select("_id course is_archived")
            .lean()
    ]);

    if (!lesson) {
        throw AppError("Lesson not found", 404);
    }

    if (lesson.is_archived) {
        throw AppError("Cannot create an exam for an archived lesson", 409);
    }

    const course = await Course.findById(lesson.course)
        .select("_id teacher")
        .lean();

    if (!course) {
        throw AppError("Course not found", 404);
    }

    if (String(course.teacher) !== String(teacher_id)) {
        throw AppError("You do not have permission to manage this lesson", 403);
    }

    return {
        lesson,
        course
    };
}

async function create_exam_service(teacher_id, exam_data) {
    const { lesson, course } = await ensure_teacher_can_manage_lesson(
        exam_data.lesson_id,
        teacher_id
    );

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

    await new_exam.save();

    return new_exam;
}

module.exports = {
    create_exam_service
};

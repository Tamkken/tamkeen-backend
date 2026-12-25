// Keep internal Mongoose fields out of all API responses.
function format_exam_for_staff(exam_data) {
    const returned_exam = exam_data.toObject
        ? exam_data.toObject()
        : { ...exam_data };

    delete returned_exam.__v;

    return returned_exam;
}

// Student-facing exam responses must never include answer keys.
function sanitize_exam_for_student(exam_data) {
    const returned_exam = format_exam_for_staff(exam_data);

    returned_exam.questions = (returned_exam.questions || []).map((question) => {
        const returned_question = question.toObject
            ? question.toObject()
            : { ...question };

        delete returned_question.correct_answer;

        return returned_question;
    });

    return returned_exam;
}

module.exports = {
    format_exam_for_staff,
    sanitize_exam_for_student
};

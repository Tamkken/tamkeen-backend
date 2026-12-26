// Builds the per-question review of a finished attempt. Never call this for an
// attempt that is still in progress: the result contains the answer keys.
function build_question_review(questions, saved_answers = []) {
    const answer_map = new Map(
        saved_answers.map((item) => [String(item.question_id), item.answer])
    );
    let wrong_answers_count = 0;
    let unanswered_count = 0;

    const reviewed_questions = questions.map((question) => {
        const question_id = String(question._id);
        const is_answered = answer_map.has(question_id);
        const student_answer = is_answered ? answer_map.get(question_id) : null;
        const is_correct = is_answered && student_answer === question.correct_answer;

        if (!is_answered) {
            unanswered_count += 1;
        } else if (!is_correct) {
            wrong_answers_count += 1;
        }

        return {
            question_id,
            type: question.type,
            question_text: question.question_text,
            options: question.options,
            student_answer,
            correct_answer: question.correct_answer,
            is_correct,
            points: question.points,
            earned_points: is_correct ? question.points : 0
        };
    });

    return {
        wrong_answers_count,
        unanswered_count,
        questions: reviewed_questions
    };
}

module.exports = { build_question_review };
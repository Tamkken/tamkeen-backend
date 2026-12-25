const AppError = require("./AppError");

function grade_exam_answers(questions, submitted_answers) {
    if (!Array.isArray(questions) || !Array.isArray(submitted_answers)) {
        throw AppError("Submitted answers must be an array", 400);
    }

    const question_map = new Map(
        questions.map((question) => [String(question._id), question])
    );
    const seen_question_ids = new Set();
    const normalized_answers = [];
    let score = 0;
    let correct_answers_count = 0;

    for (let index = 0; index < submitted_answers.length; index += 1) {
        const submitted = submitted_answers[index];
        const question_id = String(submitted.question_id || "");
        const question = question_map.get(question_id);

        if (!question) {
            throw AppError(`Answer ${index + 1} references an unknown question`, 400);
        }

        if (seen_question_ids.has(question_id)) {
            throw AppError(`Question ${index + 1} was answered more than once`, 400);
        }

        seen_question_ids.add(question_id);

        let is_correct = false;

        if (question.type === "multiple_choice") {
            if (
                !Number.isSafeInteger(submitted.answer) ||
                submitted.answer < 0 ||
                submitted.answer >= question.options.length
            ) {
                throw AppError(`Answer for question ${index + 1} is invalid`, 400);
            }

            is_correct = submitted.answer === question.correct_answer;
        } else if (question.type === "true_false") {
            if (typeof submitted.answer !== "boolean") {
                throw AppError(`Answer for question ${index + 1} must be true or false`, 400);
            }

            is_correct = submitted.answer === question.correct_answer;
        } else {
            throw AppError(`Question ${index + 1} has an unsupported type`, 400);
        }

        normalized_answers.push({
            question_id: question._id,
            answer: submitted.answer
        });

        if (is_correct) {
            score += question.points;
            correct_answers_count += 1;
        }
    }

    return {
        answers: normalized_answers,
        score,
        correct_answers_count
    };
}

module.exports = { grade_exam_answers };

function build_active_class_course_filter(class_id, subjects) {
    const active_subject_ids = (Array.isArray(subjects) ? subjects : [])
        .filter((subject) => subject && subject.is_active === true && subject._id)
        .map((subject) => subject._id);

    if (active_subject_ids.length === 0) {
        return null;
    }

    return {
        class: class_id,
        subject_id: { $in: active_subject_ids }
    };
}

module.exports = {
    build_active_class_course_filter
};

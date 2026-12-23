const mongoose = require("mongoose");
const Course = require("../models/course");
const User = require("../models/user");
const Class = require("../models/class");
const AppError = require("../utils/AppError");

const MAX_PAGE_LIMIT = 100;

const approved_teacher_filter = {
    role: "teacher",
    account_status: "active",
    approval_status: "approved"
};

const course_population = [
    {
        path: "teacher",
        select: "name role account_status approval_status"
    },
    {
        path: "class",
        select: "name education_stage is_active subjects"
    }
];

function parse_object_id(value, field_name) {
    if (!mongoose.Types.ObjectId.isValid(value)) {
        throw AppError(`${field_name} is invalid`, 400);
    }

    return value instanceof mongoose.Types.ObjectId
        ? value
        : new mongoose.Types.ObjectId(value);
}

function normalize_pagination(page, limit) {
    // Express query parameters are often strings, so safely normalize them.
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
        throw AppError(`Page must be positive and limit must be between 1 and ${MAX_PAGE_LIMIT}`, 400);
    }

    return {
        page: normalized_page,
        limit: normalized_limit
    };
}

function get_pagination_result(page, limit, total_courses, courses) {
    return {
        courses,
        pagination: {
            current_page: page,
            limit,
            total_courses,
            total_pages: Math.ceil(total_courses / limit)
        }
    };
}

function format_course_data(course_data) {
    const returned_course = course_data.toObject
        ? course_data.toObject()
        : { ...course_data };

    if (
        returned_course.class &&
        typeof returned_course.class === "object" &&
        Array.isArray(returned_course.class.subjects)
    ) {
        const subject_id = returned_course.subject_id?.toString();
        const subject = returned_course.class.subjects.find(
            (item) => item?._id?.toString() === subject_id
        );

        returned_course.subject = subject
            ? {
                _id: subject._id,
                name: subject.name,
                is_active: subject.is_active
            }
            : null;

        returned_course.class = {
            _id: returned_course.class._id,
            name: returned_course.class.name,
            education_stage: returned_course.class.education_stage,
            is_active: returned_course.class.is_active
        };
    }

    if (
        returned_course.teacher &&
        typeof returned_course.teacher === "object" &&
        returned_course.teacher._id
    ) {
        returned_course.teacher = {
            _id: returned_course.teacher._id,
            name: returned_course.teacher.name
        };
    }

    delete returned_course.__v;

    return returned_course;
}

function get_course_population(query) {
    return query.populate(course_population);
}

// Populate an already-fetched document so create/update/detail flows do not
// issue another findById query just to build the response.
async function populate_course_document(course) {
    await course.populate(course_population);
    return course;
}

async function ensure_approved_teacher(teacher_id) {
    teacher_id = parse_object_id(teacher_id, "Teacher ID");

    const teacher = await User.findOne({
        _id: teacher_id,
        ...approved_teacher_filter
    }).select("_id");

    if (!teacher) {
        throw AppError("An active and approved teacher account is required", 403);
    }

    return teacher;
}

async function ensure_active_class_subject(class_id, subject_id) {
    class_id = parse_object_id(class_id, "Class ID");
    subject_id = parse_object_id(subject_id, "Subject ID");

    const class_document = await Class.findOne({
        _id: class_id,
        is_active: true
    }).select("name education_stage is_active subjects");

    if (!class_document) {
        throw AppError("Class not found or inactive", 404);
    }

    const subject = class_document.subjects.id(subject_id);

    if (!subject || !subject.is_active) {
        throw AppError("Subject not found or inactive in this class", 404);
    }

    return {
        class_document,
        subject
    };
}

async function ensure_course_manager(course, current_user) {
    if (!current_user || !current_user.role || !current_user._id) {
        throw AppError("Authentication is required", 401);
    }

    if (current_user.role === "admin") {
        return true;
    }

    if (current_user.role !== "teacher") {
        throw AppError("Only the course owner or an admin can manage this course", 403);
    }

    await ensure_approved_teacher(current_user._id);

    if (course.teacher.toString() !== current_user._id.toString()) {
        throw AppError("You cannot manage another teacher's course", 403);
    }

    return true;
}

// Build a small MongoDB match filter. Public availability checks themselves
// happen in aggregation lookups, avoiding large teacher-ID and class-ID arrays
// being loaded into the Node.js process for every public request.
async function get_public_course_match_filters(filters = {}) {
    const course_filters = {
        is_active: true
    };

    if (filters.teacher_id) {
        const teacher_id = parse_object_id(filters.teacher_id, "Teacher ID");

        const teacher_exists = await User.exists({
            _id: teacher_id,
            ...approved_teacher_filter
        });

        if (!teacher_exists) {
            throw AppError("Teacher not found or not available", 404);
        }

        course_filters.teacher = teacher_id;
    }

    let class_id = null;

    if (filters.class_id) {
        class_id = parse_object_id(filters.class_id, "Class ID");

        const active_class_exists = await Class.exists({
            _id: class_id,
            is_active: true
        });

        if (!active_class_exists) {
            throw AppError("Class not found or inactive", 404);
        }

        course_filters.class = class_id;
    }

    if (filters.subject_id) {
        const subject_id = parse_object_id(filters.subject_id, "Subject ID");
        const subject_filter = {
            is_active: true,
            subjects: {
                $elemMatch: {
                    _id: subject_id,
                    is_active: true
                }
            }
        };

        if (class_id) {
            subject_filter._id = class_id;
        }

        const active_subject_exists = await Class.exists(subject_filter);

        if (!active_subject_exists) {
            throw AppError(
                class_id
                    ? "Class or active subject not found"
                    : "Subject not found or inactive",
                404
            );
        }

        course_filters.subject_id = subject_id;
    }

    return course_filters;
}

function get_public_course_join_stages() {
    return [
        {
            $lookup: {
                from: User.collection.name,
                let: {
                    requested_teacher_id: "$teacher"
                },
                pipeline: [
                    {
                        $match: {
                            $expr: {
                                $eq: ["$_id", "$$requested_teacher_id"]
                            }
                        }
                    },
                    {
                        $match: approved_teacher_filter
                    },
                    {
                        $project: {
                            _id: 1,
                            name: 1,
                            role: 1,
                            account_status: 1,
                            approval_status: 1
                        }
                    }
                ],
                as: "teacher_data"
            }
        },
        {
            $unwind: "$teacher_data"
        },
        {
            $lookup: {
                from: Class.collection.name,
                let: {
                    requested_class_id: "$class",
                    requested_subject_id: "$subject_id"
                },
                pipeline: [
                    {
                        $match: {
                            $expr: {
                                $and: [
                                    { $eq: ["$_id", "$$requested_class_id"] },
                                    { $eq: ["$is_active", true] }
                                ]
                            }
                        }
                    },
                    {
                        $project: {
                            _id: 1,
                            name: 1,
                            education_stage: 1,
                            is_active: 1,
                            subjects: 1
                        }
                    },
                    {
                        $addFields: {
                            subjects: {
                                $filter: {
                                    input: { $ifNull: ["$subjects", []] },
                                    as: "subject",
                                    cond: {
                                        $and: [
                                            { $eq: ["$$subject._id", "$$requested_subject_id"] },
                                            { $eq: ["$$subject.is_active", true] }
                                        ]
                                    }
                                }
                            }
                        }
                    },
                    {
                        $match: {
                            $expr: {
                                $gt: [{ $size: "$subjects" }, 0]
                            }
                        }
                    }
                ],
                as: "class_data"
            }
        },
        {
            $unwind: "$class_data"
        },
        {
            $addFields: {
                teacher: "$teacher_data",
                class: "$class_data"
            }
        },
        {
            $project: {
                teacher_data: 0,
                class_data: 0
            }
        }
    ];
}

async function create_course_service(course_data) {
    if (!course_data || typeof course_data !== "object" || Array.isArray(course_data)) {
        throw AppError("Course data is invalid", 400);
    }

    // The controller must derive teacher_id from the authenticated user,
    // not trust a teacher_id supplied directly by req.body.
    const teacher = await ensure_approved_teacher(course_data.teacher_id);

    await ensure_active_class_subject(
        course_data.class_id,
        course_data.subject_id
    );

    const new_course = new Course({
        teacher: teacher._id,
        class: course_data.class_id,
        subject_id: course_data.subject_id,
        title: course_data.title,
        description: course_data.description,
        term: course_data.term ?? null,
        academic_year: course_data.academic_year ?? null,
        price: course_data.price,
        access_duration_days: course_data.access_duration_days ?? null,
        is_active: true
    });

    await new_course.save();
    await populate_course_document(new_course);

    return format_course_data(new_course);
}

async function get_my_courses_service(teacher_id, page, limit) {
    const pagination = normalize_pagination(page, limit);
    page = pagination.page;
    limit = pagination.limit;

    await ensure_approved_teacher(teacher_id);

    const skip = (page - 1) * limit;
    const filters = { teacher: teacher_id };

    const [courses, total_courses] = await Promise.all([
        get_course_population(
            Course.find(filters)
                .sort({ createdAt: -1, _id: -1 })
                .skip(skip)
                .limit(limit)
        ).lean(),

        Course.countDocuments(filters)
    ]);

    return get_pagination_result(
        page,
        limit,
        total_courses,
        courses.map(format_course_data)
    );
}

async function get_my_course_service(course_id, current_user) {
    course_id = parse_object_id(course_id, "Course ID");

    const course = await Course.findById(course_id);

    if (!course) {
        throw AppError("Course not found", 404);
    }

    await ensure_course_manager(course, current_user);
    await populate_course_document(course);

    return format_course_data(course);
}

async function get_teachers_by_class_subject_service(class_id, subject_id) {
    const course_filters = await get_public_course_match_filters({
        class_id,
        subject_id
    });

    const teachers = await Course.aggregate([
        {
            $match: course_filters
        },
        ...get_public_course_join_stages(),
        {
            $group: {
                _id: "$teacher._id",
                name: { $first: "$teacher.name" }
            }
        },
        {
            $sort: {
                name: 1
            }
        }
    ]);

    return teachers.map((teacher) => ({
        _id: teacher._id,
        name: teacher.name
    }));
}

async function get_public_courses_service(filters = {}) {
    const pagination = normalize_pagination(filters.page, filters.limit);
    const page = pagination.page;
    const limit = pagination.limit;
    const skip = (page - 1) * limit;

    const course_filters = await get_public_course_match_filters(filters);

    const [result] = await Course.aggregate([
        {
            $match: course_filters
        },
        // Sort before the joins so MongoDB can use the course ordering index.
        {
            $sort: {
                createdAt: -1,
                _id: -1
            }
        },
        ...get_public_course_join_stages(),
        {
            $facet: {
                courses: [
                    { $skip: skip },
                    { $limit: limit }
                ],
                metadata: [
                    { $count: "total_courses" }
                ]
            }
        }
    ]);

    const courses = result?.courses || [];
    const total_courses = result?.metadata?.[0]?.total_courses || 0;

    return get_pagination_result(
        page,
        limit,
        total_courses,
        courses.map(format_course_data)
    );
}

async function get_public_course_service(course_id) {
    course_id = parse_object_id(course_id, "Course ID");

    const [course] = await Course.aggregate([
        {
            $match: {
                _id: course_id,
                is_active: true
            }
        },
        ...get_public_course_join_stages(),
        {
            $limit: 1
        }
    ]);

    if (!course) {
        throw AppError("Course not found", 404);
    }

    return format_course_data(course);
}

async function get_admin_courses_service(filters = {}) {
    const pagination = normalize_pagination(filters.page, filters.limit);
    const page = pagination.page;
    const limit = pagination.limit;

    const course_filters = {};

    if (filters.is_active !== undefined) {
        if (typeof filters.is_active !== "boolean") {
            throw AppError("is_active must be a boolean", 400);
        }

        course_filters.is_active = filters.is_active;
    }

    if (filters.teacher_id) {
        course_filters.teacher = parse_object_id(filters.teacher_id, "Teacher ID");
    }

    if (filters.class_id) {
        course_filters.class = parse_object_id(filters.class_id, "Class ID");
    }

    if (filters.subject_id) {
        course_filters.subject_id = parse_object_id(filters.subject_id, "Subject ID");
    }

    const skip = (page - 1) * limit;

    const [courses, total_courses] = await Promise.all([
        get_course_population(
            Course.find(course_filters)
                .sort({ createdAt: -1, _id: -1 })
                .skip(skip)
                .limit(limit)
        ).lean(),

        Course.countDocuments(course_filters)
    ]);

    return get_pagination_result(
        page,
        limit,
        total_courses,
        courses.map(format_course_data)
    );
}

async function get_admin_course_service(course_id) {
    course_id = parse_object_id(course_id, "Course ID");

    const course = await get_course_population(
        Course.findById(course_id)
    ).lean();

    if (!course) {
        throw AppError("Course not found", 404);
    }

    return format_course_data(course);
}

async function update_course_service(course_id, course_data, current_user) {
    course_id = parse_object_id(course_id, "Course ID");

    if (!course_data || typeof course_data !== "object" || Array.isArray(course_data)) {
        throw AppError("Course update data is invalid", 400);
    }

    const updatable_fields = [
        "class_id",
        "subject_id",
        "title",
        "description",
        "term",
        "academic_year",
        "price",
        "access_duration_days"
    ];

    const has_update = updatable_fields.some(
        (field) => course_data[field] !== undefined
    );

    if (!has_update) {
        throw AppError("At least one valid course field must be provided", 400);
    }

    const course = await Course.findById(course_id);

    if (!course) {
        throw AppError("Course not found", 404);
    }

    await ensure_course_manager(course, current_user);

    const is_changing_class_or_subject =
        course_data.class_id !== undefined ||
        course_data.subject_id !== undefined;

    if (is_changing_class_or_subject) {
        // For partial updates, keep the current value of the field that was
        // not sent, then validate the final class/subject pair together.
        const next_class_id = course_data.class_id !== undefined
            ? course_data.class_id
            : course.class;

        const next_subject_id = course_data.subject_id !== undefined
            ? course_data.subject_id
            : course.subject_id;

        await ensure_active_class_subject(next_class_id, next_subject_id);

        course.class = next_class_id;
        course.subject_id = next_subject_id;
    }

    if (course_data.title !== undefined) {
        course.title = course_data.title;
    }

    if (course_data.description !== undefined) {
        course.description = course_data.description;
    }

    if (course_data.term !== undefined) {
        course.term = course_data.term;
    }

    if (course_data.academic_year !== undefined) {
        course.academic_year = course_data.academic_year;
    }

    if (course_data.price !== undefined) {
        course.price = course_data.price;
    }

    if (course_data.access_duration_days !== undefined) {
        course.access_duration_days = course_data.access_duration_days;
    }

    await course.save();
    await populate_course_document(course);

    return format_course_data(course);
}

async function update_course_status_service(course_id, current_status, new_status) {
    course_id = parse_object_id(course_id, "Course ID");

    if (typeof current_status !== "boolean" || typeof new_status !== "boolean") {
        throw AppError("Course statuses must be booleans", 400);
    }

    if (current_status === new_status) {
        throw AppError("The requested course status is unchanged", 400);
    }

    if (new_status === true) {
        const course = await Course.findById(course_id);

        if (!course) {
            throw AppError("Course not found", 404);
        }

        const teacher = await User.findOne({
            _id: course.teacher,
            ...approved_teacher_filter
        }).select("_id");

        if (!teacher) {
            throw AppError(
                "Course teacher must be active and approved before activating the course",
                409
            );
        }

        await ensure_active_class_subject(course.class, course.subject_id);
    }

    const updated_course = await Course.findOneAndUpdate(
        {
            _id: course_id,
            is_active: current_status
        },
        {
            $set: {
                is_active: new_status
            }
        },
        {
            returnDocument: "after",
            runValidators: true
        }
    );

    if (updated_course) {
        await populate_course_document(updated_course);
        return format_course_data(updated_course);
    }

    const existing_course = await Course.findById(course_id).select("is_active");

    if (!existing_course) {
        throw AppError("Course not found", 404);
    }

    throw AppError(
        `Course is already ${existing_course.is_active ? "active" : "inactive"}`,
        409
    );
}

async function deactivate_course_service(course_id) {
    return update_course_status_service(course_id, true, false);
}

async function activate_course_service(course_id) {
    return update_course_status_service(course_id, false, true);
}

module.exports = {
    create_course_service,
    get_my_courses_service,
    get_my_course_service,
    get_teachers_by_class_subject_service,
    get_public_courses_service,
    get_public_course_service,
    get_admin_courses_service,
    get_admin_course_service,
    update_course_service,
    deactivate_course_service,
    activate_course_service
};

const {
    get_all_classes_service,
    get_all_classes_admin_service,
    get_class_by_id_service,
    create_class_service,
    update_class_service,
    deactivate_class_service,
    activate_class_service,
    add_subject_service,
    update_subject_service,
    deactivate_subject_service,
    activate_subject_service
} = require("../services/class.service");

const get_all_classes = async (req, res, next) => {
    try {
        const classes = await get_all_classes_service(
            req.class_filters.education_stage
        );

        return res.status(200).json({
            success: true,
            message: "Classes retrieved successfully",
            data: classes
        });
    } catch (error) {
        return next(error);
    }
};

const get_all_classes_admin = async (req, res, next) => {
    try {
        const classes = await get_all_classes_admin_service(req.class_filters);

        return res.status(200).json({
            success: true,
            message: "Classes retrieved successfully",
            data: classes
        });
    } catch (error) {
        return next(error);
    }
};

const get_class = async (req, res, next) => {
    try {
        const class_data = await get_class_by_id_service(req.params.id);

        return res.status(200).json({
            success: true,
            message: "Class retrieved successfully",
            data: class_data
        });
    } catch (error) {
        return next(error);
    }
};

const create_class = async (req, res, next) => {
    try {
        const class_data = {
            name: req.body.name.trim(),
            education_stage: req.body.education_stage,
            subjects: req.body.subjects || []
        };

        const new_class = await create_class_service(class_data);

        return res.status(201).json({
            success: true,
            message: "Class created successfully",
            data: new_class
        });
    } catch (error) {
        return next(error);
    }
};

const update_class = async (req, res, next) => {
    try {
        const class_data = {};

        if (req.body.name !== undefined) {
            class_data.name = req.body.name.trim();
        }

        if (req.body.education_stage !== undefined) {
            class_data.education_stage = req.body.education_stage;
        }

        const updated_class = await update_class_service(
            req.params.id,
            class_data
        );

        return res.status(200).json({
            success: true,
            message: "Class updated successfully",
            data: updated_class
        });
    } catch (error) {
        return next(error);
    }
};

const deactivate_class = async (req, res, next) => {
    try {
        const updated_class = await deactivate_class_service(req.params.id);

        return res.status(200).json({
            success: true,
            message: "Class deactivated successfully",
            data: updated_class
        });
    } catch (error) {
        return next(error);
    }
};

const activate_class = async (req, res, next) => {
    try {
        const updated_class = await activate_class_service(req.params.id);

        return res.status(200).json({
            success: true,
            message: "Class activated successfully",
            data: updated_class
        });
    } catch (error) {
        return next(error);
    }
};

const add_subject = async (req, res, next) => {
    try {
        const updated_class = await add_subject_service(
            req.params.id,
            req.body.name.trim()
        );

        return res.status(201).json({
            success: true,
            message: "Subject added successfully",
            data: updated_class
        });
    } catch (error) {
        return next(error);
    }
};

const update_subject = async (req, res, next) => {
    try {
        const updated_class = await update_subject_service(
            req.params.id,
            req.params.subject_id,
            req.body.name.trim()
        );

        return res.status(200).json({
            success: true,
            message: "Subject updated successfully",
            data: updated_class
        });
    } catch (error) {
        return next(error);
    }
};

const deactivate_subject = async (req, res, next) => {
    try {
        const updated_class = await deactivate_subject_service(
            req.params.id,
            req.params.subject_id
        );

        return res.status(200).json({
            success: true,
            message: "Subject deactivated successfully",
            data: updated_class
        });
    } catch (error) {
        return next(error);
    }
};

const activate_subject = async (req, res, next) => {
    try {
        const updated_class = await activate_subject_service(
            req.params.id,
            req.params.subject_id
        );

        return res.status(200).json({
            success: true,
            message: "Subject activated successfully",
            data: updated_class
        });
    } catch (error) {
        return next(error);
    }
};

module.exports = {
    get_all_classes,
    get_all_classes_admin,
    get_class,
    create_class,
    update_class,
    deactivate_class,
    activate_class,
    add_subject,
    update_subject,
    deactivate_subject,
    activate_subject
};
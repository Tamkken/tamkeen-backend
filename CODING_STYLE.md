# EduAI Coding Style Guide

## 1. Purpose

This document defines the agreed coding rules for the EduAI MVP. The goal is to keep the code readable, direct, secure, and consistent with the user's existing Node.js / Express / Mongoose style. Prefer the simplest implementation that correctly handles the requirement. Do not add architecture, dependencies, or abstractions without a concrete need and prior discussion.

## 2. Technology and project boundaries

### Backend

- Node.js
- Express.js
- JavaScript (no TypeScript)
- MongoDB with Mongoose
- CommonJS: `require` and `module.exports`

### Frontend

- React.js with JavaScript.
- Frontend and backend are separate repositories.
- Backend API response data and domain field names use `snake_case` where applicable.
- React-required names and framework APIs must retain their required casing. For example, React component identifiers use `PascalCase`, and React/DOM properties such as `onClick` remain unchanged.
- Frontend-specific component and styling conventions should be documented when the React implementation begins; do not force backend CommonJS conventions into the browser build.

## 3. Backend architecture

Use the agreed layer-based structure:

```text
src/
    config/
    models/
    controllers/
    services/
    routes/
    middleware/
    validators/
    utils/
    constants/
    app.js
    server.js
```

The request flow is:

```text
Routes -> Validation Middleware -> Authentication / Authorization Middleware
       -> Controller -> Service -> Model -> MongoDB
```

Responsibilities:

- **Routes:** define HTTP methods and paths, then attach the relevant middleware and controller. No business logic or Mongoose queries.
- **Validators:** validate request shape, required fields, types, formats, lengths, and simple input constraints. Validators are separate files and are attached as middleware in routes.
- **Middleware:** handle authentication, role/permission checks, and centralized error handling.
- **Controllers:** coordinate the HTTP request and response. Read validated request data, call the service, and return the response. Do not put business rules or Mongoose queries here.
- **Services:** own all business logic and Mongoose operations. This includes ownership checks, approval checks, course availability rules, subscription rules, payment rules, and other domain decisions.
- **Models:** define Mongoose schemas, field types, defaults, indexes, and database-level validation.
- **Utils:** contain small reusable helpers that do not belong to a specific business feature.
- **Constants:** contain shared fixed values such as roles, account states, and payment states.

Do not add a Repository layer or dependency-injection framework for the MVP.

## 4. Naming conventions

Use `snake_case` for application-owned variables, functions, service methods, and domain fields:

```js
const course_title = "Math Course";
const student_id = req.user._id;

const create_course = async (req, res, next) => {};

async function create_course_service(course_data) {}
```

Exceptions that must retain their framework/library conventions:

- Mongoose methods such as `findById`, `findOne`, and `findByIdAndUpdate`.
- Express methods and properties such as `status`, `json`, and `params`.
- `require`, `module.exports`, and standard JavaScript built-ins.
- React component identifiers (`PascalCase`) and framework-required property names.

Use clear, explicit names. Avoid unexplained abbreviations. Keep model variables in `PascalCase`, such as `Course` and `User`.

## 5. CommonJS modules

Backend files must use CommonJS consistently:

```js
const Course = require("../models/course");
const { create_course_service } = require("../services/course.service");

module.exports = {
    create_course,
};
```

Do not mix `import` / `export` with `require` / `module.exports` in the backend.

## 6. Validation rules

All request validation must live in dedicated files under `validators/` and run as middleware before the controller.

Example route:

```js
router.post(
    "/create_course",
    protect,
    validate_create_course,
    create_course
);
```

Example validator:

```js
const AppError = require("../utils/AppError");

const validate_create_course = (req, res, next) => {
    const course_title = req.body.title;
    const course_price = req.body.price;

    if (typeof course_title !== "string" || !course_title.trim()) {
        return next(AppError("Course title is required", 400));
    }

    if (!Number.isSafeInteger(course_price) || course_price <= 0) {
        return next(AppError("Course price must be a positive integer", 400));
    }

    return next();
};

module.exports = {
    validate_create_course,
};
```

Validation responsibilities:

- Check required fields, data types, allowed formats, string lengths, numeric ranges, and allowed enum values.
- Validate price values as whole Egyptian pounds only. A value such as `300` is valid; `300.5` is invalid. Do not accept piasters or decimal prices from the frontend or API.
- Do not put database lookups or business decisions in validators. For example, checking whether a teacher is approved, whether a class/subject combination is allowed, or whether a student already owns a course belongs in the service.
- Keep Mongoose schema validation as a second layer for database integrity. Request validation does not replace schema constraints.
- Do not add a validation library without explaining the benefit and getting approval.

## 7. Controllers

Controllers should be `async` arrow functions. Their responsibilities are limited to HTTP coordination:

1. Read already-validated request data and authenticated user information.
2. Call the appropriate service with explicit values.
3. Set the correct HTTP status and response body.
4. Forward unexpected or known errors to the centralized error middleware.

Example:

```js
const create_course = async (req, res, next) => {
    try {
        const course_data = {
            title: req.body.title.trim(),
            description: req.body.description.trim(),
            class_id: req.body.class_id,
            subject_id: req.body.subject_id,
            price: req.body.price,
            teacher_id: req.user._id
        };

        const new_course = await create_course_service(course_data);

        return res.status(201).json({
            success: true,
            message: "Course created successfully",
            data: new_course
        });
    } catch (error) {
        return next(error);
    }
};
```

Do not pass the entire `req` or `res` object to services. Pass only the values the service needs.

## 8. Services and business logic

Services must contain all business logic and Mongoose operations. Use named `async function` declarations for service methods.

Example:

```js
const Course = require("../models/course");
const AppError = require("../utils/AppError");

async function create_course_service(course_data) {
    const new_course = new Course({
        title: course_data.title,
        description: course_data.description,
        teacher: course_data.teacher_id,
        class: course_data.class_id,
        subject: course_data.subject_id,
        price: course_data.price
    });

    await new_course.save();

    return new_course;
}

module.exports = {
    create_course_service
};
```

Business rules that belong in services include:

- A teacher must be approved and active before creating or changing courses.
- A teacher can manage only their own courses.
- A course must use a valid class and subject relationship.
- Inactive courses cannot receive new subscriptions, while existing subscribers retain access according to the agreed rules.
- A student can have only one active subscription record for the same course.
- Payment confirmation must be verified before granting course access.
- Payment webhook processing and subscription creation must be idempotent and use MongoDB transactions where required.

Do not add `try/catch` in a service just to catch an error and immediately rethrow the same error. Add a catch only when the service actually handles the error, adds useful context, or performs required cleanup. Otherwise let the error reach the controller's `catch` and centralized error middleware.

## 9. Error handling

Use the agreed `AppError` helper for known application errors, with a message and HTTP status code:

```js
throw AppError("Course not found", 404);
```

Controllers use `try/catch` and forward errors with `next(error)`. A centralized error middleware formats the response.

Rules:

- Do not expose stack traces, database details, secret values, or raw internal errors to the client.
- Known errors should use meaningful status codes (for example, 400, 401, 403, 404, or 409).
- Unexpected errors should produce a generic 500 response while details are logged safely on the server.
- Do not catch an error and silently continue.
- Keep the response format consistent across APIs.

## 10. API response format

Success:

```js
{
    success: true,
    message: "Course created successfully",
    data: new_course
}
```

Error:

```js
{
    success: false,
    message: "Course not found"
}
```

Use appropriate HTTP status codes:

- `200`: successful read or update.
- `201`: successful creation.
- `400`: invalid request data.
- `401`: authentication required or invalid.
- `403`: authenticated user lacks permission.
- `404`: resource not found.
- `409`: conflicting state or duplicate operation.
- `500`: unexpected server error.

Do not return different response shapes for the same category of operation without a reason.

## 11. Mongoose and database conventions

- Define schemas with `mongoose.Schema`.
- Use explicit field types, `required`, `trim`, `enum`, `min`, `max`, and defaults where appropriate.
- Use `timestamps: true` where creation/update timestamps are needed.
- Use `ObjectId` references between the independent collections agreed for EduAI.
- Use indexes and unique compound indexes where the business rules require them.
- Use Mongoose queries in services, not controllers or routes.
- Use `async/await` for database operations.
- Use `runValidators: true` for update operations when schema validation must run.
- Use MongoDB transactions for workflows that must succeed or fail together, such as verified payment processing and subscription creation. The database must run as a replica set or an appropriate MongoDB Atlas deployment.
- Store course prices as positive safe integers in whole EGP. Do not store decimal prices.

## 12. Code complexity and dependencies

The selected style is **simple and professional**:

- Prefer straightforward functions and explicit control flow.
- Use arrays, objects, and sets when they solve a real problem.
- Avoid unnecessary classes, factories, repository abstractions, generic frameworks, and over-engineered helpers.
- Avoid deeply nested conditionals where a clear early return is simpler.
- Do not add packages without stating what problem they solve and why built-in JavaScript, Express, or Mongoose features are insufficient.
- Keep functions focused and avoid duplicating business rules.

## 13. Tests

Keep tests in a separate `tests/` directory. Tests should cover successful requests, invalid input, unauthorized access, forbidden access, missing records, duplicate operations, and relevant transaction failures. Choose the test libraries after reviewing the final package setup; do not add dependencies silently.

## 14. Frontend-specific note

The frontend uses React and JavaScript in its own repository. Maintain the same preference for readable, direct code and avoid unnecessary abstractions. Follow React's required naming conventions for components and framework properties. Establish detailed component, hooks, state, and CSS conventions when the static prototype is approved and the React implementation begins.

## 15. Non-negotiable project rules

- No TypeScript.
- No backend ES module syntax; use CommonJS.
- No business logic in controllers or routes; business logic belongs in services.
- Request validation belongs in dedicated validator files and runs as route middleware.
- No Mongoose queries in controllers or routes.
- No unnecessary dependencies or architecture layers.
- No notifications feature in the EduAI MVP.
- Do not change agreed API contracts, field names, or business rules without discussing the change first.
- Before implementing a feature, inspect the related files and follow this guide.

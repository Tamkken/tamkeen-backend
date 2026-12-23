const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.join(__dirname, "..");
const app = fs.readFileSync(path.join(root, "public/assets/js/app.js"), "utf8");
const html = fs.readFileSync(path.join(root, "public/index.html"), "utf8");

test("teacher profile uses an in-page scroll action instead of a fake SPA route", () => {
    assert.match(app, /data-action="scroll-teacher-courses"/);
    assert.match(app, /id="teacher-courses-list"/);
    assert.match(app, /case "scroll-teacher-courses"[\s\S]*?scrollIntoView/);
});

test("legacy teacher-courses-list URL has a graceful destination", () => {
    assert.match(app, /path === "\/teacher-courses-list"[\s\S]*?return renderTeachers\(query\)/);
});

test("course detail uses backend authorization, not payment history, to show access", () => {
    const detailStart = app.indexOf("async function renderCourseDetail(");
    const detailEnd = app.indexOf("async function renderLearningRoom(", detailStart);
    const detailSource = app.slice(detailStart, detailEnd);
    assert.match(detailSource, /const hasAccess = \(lessons \|\| \[\]\)\.some\(\(lesson\) => !lesson\.is_free && lesson\.can_watch\)/);
    assert.doesNotMatch(detailSource, /getStudentPayments\(/);
    assert.match(detailSource, /access_duration_days/);
    assert.match(detailSource, /إتاحة الكورس مدى الحياة/);
});

test("contact form does not claim success when no sending API exists", () => {
    assert.match(app, /نموذج التواصل غير متصل بخدمة إرسال حاليًا/);
    assert.doesNotMatch(app, /تم استلام رسالتك بنجاح/);
});

test("index declares its application assets and a favicon", () => {
    assert.match(html, /href="\/assets\/css\/styles\.css"/);
    assert.match(html, /src="\/config\.js"/);
    assert.match(html, /src="(?:\.\/|\/)assets\/js\/app\.js"/);
    assert.match(html, /rel="icon"/);
});

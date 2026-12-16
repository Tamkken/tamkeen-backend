# EduAI — تقوية Payment API (الجولة الثانية)

المرجع: توثيق Kashier الرسمي (Webhooks, Webhook payloads, Order reconciliation, Payment reason codes, Refunds).

## 1) الثغرات والسيناريوهات اللي اتغطت

| # | المشكلة | الأثر | الإصلاح |
|---|---------|-------|---------|
| 1 | **Refund ضايع**: لو webhook الاسترداد ماوصلش، الكود مكانش بيسأل Kashier تاني عن الدفعات الناجحة | الطالب يتردله فلوسه ويفضل معاه الكورس | `reconcile_succeeded_payment_refund` + الـ sweeper بيراجع الدفعات الناجحة (آخر 30 يوم، كل 6 ساعات). استرداد كلي ⇒ `refunded` + `revoked`. جزئي ⇒ `review_required` فقط (عشان ماتتحسبش مرتين مع الـ webhook). |
| 2 | **`FAILURE` بكود مجهول النتيجة** (`k_timeout`, `LOCK_FAILURE`, `TIMED_OUT`, `SUBMITTED`, `k_101`...): كان بيتسجل "فشل" | Kashier بتقول صراحة إن `k_timeout` لازم يتطابق مع الـ order ومايتقراش فشل | بيتتجاهل والدفع يفضل `pending` والمطابقة تقرر. الـ audit بيتسجل باسم `pay:indeterminate` عشان ماياخدش مفتاح الـ audit بتاع النتيجة النهائية. |
| 3 | **`reconcilation: "NA"` كان بيمنع تأكيد دفع حقيقي** | لو الـ webhook ضاع الطالب يفضل "قيد المراجعة" | الـ orders API (Secret Key + TLS) هو المرجع: `CAPTURED` + `pay SUCCESS` + كود معتمد + مبلغ/عملة مطابقين ⇒ تأكيد، حتى لو `NA`. `Failed` ⇒ مراجعة يدوية. `Not_Exists` ⇒ انتظار. |
| 4 | **قفل الطالب**: Payment منتهي وKashier مالهاش order، لكن endpoint الـ session رجّع شكل غير متوقع ⇒ `409` على كل محاولة شراء | الطالب مايقدرش يشتري الكورس أبدًا | لو مفيش order عند Kashier والـ session انتهت ⇒ يتقفل `expired` من غير الاعتماد على endpoint الـ session. |
| 5 | **تغيير السعر أثناء وجود محاولة pending** | الطالب يتاخد منه سعر قديم | لو سعر الكورس اتغير، المحاولة القديمة بتتقفل وبتتعمل جديدة بالسعر الحالي (والدفع المتأخر على القديمة لسه بيتقبل بالمبلغ اللي اتسحب فعلًا). |
| 6 | **Payment اتعلّم `failed` وبعدين اتدفع متأخر والـ webhook ضاع** | دفع من غير اشتراك | الـ sweeper بيدّي كل محاولة فاشلة (آخر 7 أيام) نظرة واحدة. |
| 7 | **polling سريع على `/reconcile/:id`** | كل طلب بيكلّم Kashier | cooldown 5 ثواني من قاعدة البيانات (`reconciliation_status: "recently_checked"`). الـ frontend مابيتأثرش (بيقرأ `status` بس). |
| 8 | **endpoint الـ webhook مفتوح بدون أي limit** | إغراق بطلبات مزورة | `payment_webhook_limiter` (300/دقيقة لكل IP، عالي عمدًا عشان إعادة محاولات Kashier). |
| 9 | `ngrok` (32MB) و `.env.*` ممكن يتشالوا في الـ ZIP | تسريب أسرار | `.gitignore` اتحدّث. |

## 2) الملفات

**معدّلة:**
`src/services/payment.service.js`, `src/utils/kashier_order_reconciliation.js`, `src/utils/kashier_response_codes.js`, `src/utils/kashier_webhook_policy.js`, `src/middleware/rate_limit.middleware.js`, `src/routes/payment.router.js`, `.gitignore`, `tests/payment.service.test.js`, `tests/kashier_order_reconciliation.test.js`, `tests/kashier_webhook_policy.test.js`

**جديدة:** `docs/PAYMENT_HARDENING_ROUND2.md` (الملف ده)

مفيش تغيير في: الـ API contracts، أسماء الحقول، الـ models، الـ validators، الـ controller، `package.json` (الاختبارات الجديدة جوه ملفات موجودة أصلًا).

## 3) قرارات اتاخدت (راجعها)

- **قبول `NA`** في المطابقة (بند 3). لو تفضّل الصرامة القديمة: في `evaluate_kashier_order_reconciliation` اقبل `verdict === "ok"` بس.
- **الاسترداد الجزئي** لسه بيبقي الوصول ويتعلّم للمراجعة (سياسة المنتج قرارك).
- مزامنة الاسترداد بتعتمد على `totalRefundedAmount` في الـ orders API (موثّق في Kashier).

## 4) النشر

1. انسخ الملفات فوق المشروع ثم `npm test` و `npm run check`.
2. الـ sweeper نفسه (`npm run payments:sweep`) هو اللي بيعمل مزامنة الاسترداد، فاتأكد إنه متجدول كل 10–15 دقيقة.
3. راقب الـ log: `[PAYMENT REFUND SWEEP ERROR]` و `[KASHIER WEBHOOK IGNORED]` (سبب `indeterminate_failure_code`).
4. راجع `db.payments.find({ review_required: true })` دوريًا.

## 5) تنبيه أمني مهم

الـ ZIP اللي اترفع فيه **`.env` الحقيقي** (مفاتيح Kashier وMongo وJWT وBunny وباسورد الأدمن). اعتبرهم مكشوفين وغيّرهم كلهم (rotate). الـ ZIP المسلَّم مفيهوش `.env`.

## 6) حدود التحقق

- `npm test`: **192 اختبار نجح** (كان 176) و `npm run check` نجح. تم تشغيل الـ route فعليًا: payload ناقص ⇒ 400، توقيع مزوّر ⇒ 401 مع الـ rate limit.
- اختبارات الـ service على قاعدة بيانات وهمية في الذاكرة، مش MongoDB ولا Kashier حقيقي. شغّل `npm run test:payment:real-db` عندك.
- **لازم تتأكد منه في TEST mode**: هل `data.amount` في أحداث الـ refund هو مبلغ الاسترداد ولا مبلغ الطلب (الكود بيتعامل مع الحالتين، لكن الاسترداد الجزئي لو اتبعت بمبلغ الطلب هيتفسّر كلي).
- مفيش admin API لقائمة المراجعة (`review_required`)؛ ده feature جديد محتاج موافقتك قبل ما أضيفه.

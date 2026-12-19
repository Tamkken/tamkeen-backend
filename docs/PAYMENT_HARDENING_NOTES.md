# EduAI — تقوية Payment API (مراجعة شاملة)

> الملف ده بيلخّص اللي اتلقى في مراجعة `payment` والملفات اللي بيستدعيها، وإيه اللي اتصلّح، وإيه القرارات اللي لسه محتاجة منك.
> المرجع: توثيق Kashier الرسمي (Webhooks, Webhook payloads, Payment sessions, Order reconciliation, Refunds).

## 1) المشاكل اللي اتلقت واتصلحت

### حرجة (فلوس اتسحبت والطالب مادخلش الكورس، أو العكس)

| # | المشكلة | الإصلاح |
|---|---------|---------|
| 1 | **SUCCESS متأخر بعد FAILURE كان بيترفض**: الـ webhook كان بيقبل `pending/expired` بس، فلو الدفع نجح بعد فشل (أو عملية فشلت محليًا وبعدين نجحت) بيرد 409 وKashier بيعتبره "اتسلّم" ومبيعيدش المحاولة → الطالب دفع ومعندوش اشتراك. | `failed` بقى مسموح له يتحول لـ `succeeded` (زي مسار الـ reconcile). |
| 2 | **الاسترداد (refund/void/reversal) كان بيتجاهل** → الطالب يسترد فلوسه ويفضل معاه الكورس. | معالجة كاملة: استرداد كلي ⇒ `Payment.status=refunded` + `Subscription.status=revoked`. استرداد جزئي ⇒ الوصول يفضل + `review_required`. تجميع الاستردادات الجزئية لحد ما توصل للسعر الكامل. idempotent. |
| 3 | **إعادة الشراء بعد استرداد**: كود الـ webhook كان بيدوّر على أي Subscription (حتى الملغية) ولو لقاها مبيعملش حاجة → الطالب يدفع تاني ومياخدش وصول. | الاشتراك الملغي بيتفعّل تاني عند الدفع الجديد. |
| 4 | **دفع مرتين (double charge)** كان بيتسجل في اللوج بس ومحدش يعرف. | `review_required=true` + سبب (`second_successful_transaction` / `duplicate_purchase`) على الـ Payment. |
| 5 | **أي رفض (مبلغ مختلف / كود غير معتمد / عملة مختلفة / طلب مش معروف) كان بيرد 409 من غير أي أثر** وبعدها Kashier مبيحاولش تاني. | كل حالة بتتسجل في `payment_webhook_events` وبتتعمل `review_required` على الـ Payment. |
| 6 | **ترتيب الأحداث**: SUCCESS بعد الـ refund كان ممكن يرجّع الوصول. | لو الـ Payment `refunded` الحدث بيتتجاهل؛ ولو الـ refund وصل قبل الـ pay بيتمنع منح الوصول. |

### متوسطة

| # | المشكلة | الإصلاح |
|---|---------|---------|
| 7 | الـ frontend **مكانش بيستدعي `/reconcile` خالص** (الملف الموثّق بيقول إنه بيعمل كده لكن `app.js` مفيهوش). لو الـ webhook اتأخر الطالب يفضل "قيد المراجعة". | صفحة نتيجة الدفع بتطلب reconcile في المحاولات 2/4/6/8. |
| 8 | **لا يوجد حماية من Webhook ضائع** لو الطالب مرجعش للصفحة. | `scripts/reconcile_pending_payments.js` (cron) + `sweep_pending_payments_service`. |
| 9 | Payment معلّق بدون session (السيرفر وقع بين خطوتين) كان بيحبس الطالب 30 دقيقة. | بعد 45 ثانية بيتقفل تلقائيًا وتتعمل محاولة جديدة. |
| 10 | **Double click**: الطلب التاني كان بيرجّع 409 "A payment session is being created". | بيستنى الـ session وبيرجّع نفس رابط الدفع. |
| 11 | رابط دفع ميت (محاولة فشلت وWebhook ضاع) كان بيتعاد استخدامه. | فحص best-effort لحالة الـ session عند إعادة الاستخدام (لو فشل الفحص مبيمنعش الدفع). |
| 12 | Payment منتهي لكن الطالب دفع في آخر ثانية: الكود كان بيرمي 409 ويفضل معلّق. | بيعمل reconcile الأول؛ لو اتدفع بيفعّل الاشتراك. |
| 13 | **توقيع Webhook**: `encodeURIComponent` مبيشفّرش `! ' ( ) *` بينما مرجع Kashier بيشفّرهم (RFC3986). قيمة فيها واحد منهم = توقيع غلط. | ترميز صارم + دعم `null` و المفاتيح الغايبة زي كود Kashier المرجعي. |
| 14 | مقارنة المبلغ كانت `Number === Number` | مقارنة بالقروش (`amount_matches`). |
| 15 | لا يوجد **rate limit على `create_payment`** (كل طلب ممكن يفتح session عند Kashier)، و limiter الـ reconcile كان قبل `protect` (بالـ IP). | limiter لكل طالب (10 / 10 دقايق للإنشاء، 20 / 5 دقايق للـ reconcile). |
| 16 | إعدادات Kashier كانت بتتفحص عند أول دفع بس. | فحص عند تشغيل السيرفر (في `production` بيقفل لو الإعداد غلط)، وفي live بيرفض روابط ngrok/localhost. |
| 17 | GET لـ Kashier بدون إعادة محاولة. | إعادة محاولة واحدة للـ GET فقط (الـ POST مبيتعادش عشان ميتعملش session مكرر). |
| 18 | `get_my_payment` كان بيرجّع `checkout_url` حتى بعد انتهاء الجلسة. | بيرجّعه بس لو لسه صالح. |
| 19 | `npm test` كان ناقصه ملفات payment. | اتضافت. |

### Audit log جديد
`payment_webhook_events`: صف لكل (event, transactionId, status) فيه النتيجة (`applied/ignored/mismatch/rejected/review/refund_applied`). مفيهوش بيانات كارت. بيشتغل كمان كـ idempotency على مستوى قاعدة البيانات.

## 2) الملفات

**معدّلة:** `src/services/payment.service.js` (إعادة كتابة), `src/controllers/payment.controller.js`, `src/routes/payment.router.js`, `src/validators/payment.validator.js`, `src/middleware/rate_limit.middleware.js`, `src/models/payment.js`, `src/models/subscription.js`, `src/utils/kashier_signature.js`, `src/utils/kashier_order_reconciliation.js` (تصدير فقط), `src/server.js`, `public/assets/js/app.js`, `public/assets/js/helpers.js`, `package.json`, `tests/payment.signature.test.js`

**جديدة:** `src/config/kashier.js`, `src/models/payment_webhook_event.js`, `src/utils/kashier_webhook_policy.js`, `scripts/reconcile_pending_payments.js`, `tests/payment.service.test.js`, `tests/kashier_webhook_policy.test.js`, `tests/helpers/fake_models.js`

## 3) خطوات النشر

1. انسخ الملفات فوق المشروع ثم `npm test` و `npm run check`.
2. شغّل السيرفر مرة (Mongoose هيبني الـ indexes الجديدة تلقائيًا: `payment_webhook_events`, و index للـ review/sweeper). تأكد إن `autoIndex` شغال أو ابنِهم يدويًا في production.
3. جدول الـ sweeper كل 10–15 دقيقة: `npm run payments:sweep`.
4. في داشبورد Kashier: اشترك الـ webhook في أحداث `pay` و `refund` و `partial_refund` و `void` و `reversal` (لو بتستخدم Webhook management)، لأن الـ `serverWebhook` على مستوى الـ session بيستلم كل أحداث الـ session تلقائيًا.
5. راجع الـ review queue دوريًا: `db.payments.find({ review_required: true })` (وشوف `review_reason` بـ `.select("+review_reason")`).

## 4) قرارات محتاجة منك (مش هخمّن بدالك)

- **الاسترداد الجزئي**: حاليًا الوصول بيفضل ويتعلّم للمراجعة. لو سياسة المنصة غير كده (مثلًا تلغي الوصول) غيّره في `apply_reversal_event`.
- **شرط `reconcilation: "OK"` في المطابقة**: سبته صارم زي ما كان (Kashier بتقول `NA` = لسه متطابقش). لو لقيت طلبات حقيقية بتفضل `NA` فترة طويلة رغم نجاحها، ممكن نقبل `NA` للمعاملات `SUCCESS + CAPTURED`. الـ webhook والـ sweeper بيغطّوا الفجوة في الأثناء.
- **`maxFailureAttempts: 1`**: أي محاولة فاشلة (رقم كارت غلط) بتقفل الـ session والطالب يبدأ من جديد. رفعها لـ 2–3 أقل إزعاجًا، والكود الجديد آمن معاها (SUCCESS بعد FAILURE بيتقبل).
- **`saveCard: "optional"`**: منصة تعليمية غالبًا مش محتاجة حفظ الكارت؛ لو مش محتاجه اتأكد من Kashier إنك تقدر تقفله.

## 5) تنبيهات أمنية مهمة (خارج كود الدفع)

- ملف **`.env` الحقيقي كان جوه الـ ZIP اللي رفعته** (فيه مفاتيح Kashier وMongo وJWT وBunny وباسورد الأدمن). اعتبرهم مكشوفين: **غيّرهم كلهم** (rotate)، ومتشاركش الـ ZIP تاني من غير ما تشيل `.env`. الـ ZIP اللي أنا سلمته مفيهوش `.env`.
- ملف `ngrok` (32MB) جوه المشروع — أضفه لـ `.gitignore`.
- لو بتنشر ورا reverse proxy اضبط `TRUST_PROXY` صح (عدد الـ proxies) وإلا الـ rate limit هيشتغل على IP غلط.

## 6) حدود التحقق

- اتشغّل `npm test`: **176 اختبار نجح** و `npm run check` نجح على 86 ملف.
- اختبارات الـ service (35) شغالة على **قاعدة بيانات وهمية في الذاكرة** (بتحاكي الـ unique indexes والـ transactions)، مش MongoDB حقيقي ولا Kashier حقيقي.
- **مش متأكد منه ولازم تتحقق في TEST mode**: شكل payload أحداث الـ refund (التوثيق بيذكر الأحداث لكن مبيعرضش مثال كامل لـ `data.amount` فيها: هل هو مبلغ الاسترداد أم مبلغ الطلب؟ الكود بيتعامل مع الحالتين: لو = السعر الكامل ⇒ استرداد كلي). وكمان شكل رد `GET /sessions/:id/payment`.
- شغّل `npm run test:payment:real-db` في بيئتك بعد النسخ للتأكد من الـ E2E الحقيقي (مجرّبتوش هنا).

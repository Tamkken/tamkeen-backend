# EduAI — تقوية Payment API (الجولة الثالثة)

المراجع: توثيق Kashier الرسمي (Webhooks, Webhook payloads, Order reconciliation, Search orders).

## 1) الثغرات والسيناريوهات اللي اتغطت

| # | المشكلة | الأثر | الإصلاح |
|---|---------|-------|---------|
| 1 | **طلب `REVERSED` عند Kashier**: التوثيق بيذكر الحالة دي ضمن حالات الـ order، والكود كان بيقرا `totalRefundedAmount` بس | الطالب فلوسه رجعت ويفضل معاه الكورس | `reconcile_succeeded_payment_refund` بتعامل `REVERSED` كاسترداد كلي. |
| 2 | **دفع مرتين لنفس الكورس ثم استرداد الدفعة اللي صاحبة الاشتراك** | الاشتراك كان بيتلغي رغم إن الدفعة التانية لسه مدفوعة | لو فيه دفعة `succeeded` تانية، الاشتراك بيتحوّل لها بدل ما يتلغي. |
| 3 | **محاولة pending تانية بعد نجاح الدفع** | الطالب يشوف "قيد التأكيد" للأبد وممكن يدفع تاني بالغلط | أي محاولة pending تانية لنفس الكورس بتتقفل (`expired`) أول ما الاشتراك يتفعّل (ولو اتدفعت متأخر بتتسجل كـ duplicate للمراجعة). |
| 4 | **Race: الاشتراك اتفعّل بين الفحص الأول وفتح الـ session** | session مكررة ودفع مزدوج | إعادة فحص الاشتراك قبل استدعاء Kashier، ولو موجود بيتقفل الـ payment ويرد 409. |
| 5 | **الـ sweeper كان بيسأل Kashier عن كل محاولة متروكة كل 15 دقيقة لمدة 7 أيام** (حوالي 670 طلب لكل محاولة) | استنزاف الـ orders API وrate limits | فترات تدريجية: أقل من ساعتين كل 15 دقيقة، لحد 24 ساعة كل ساعتين، بعد كده مرة يوميًا. |
| 6 | **محاولات pending من غير session** (السيرفر وقع) كانت بتفضل pending لحد ما الطالب يرجع | بيانات وسخة | الـ sweeper بيقفلها بدون أي طلب شبكة (`abandoned_closed`). |
| 7 | **صف بيفشل دايمًا في الـ sweeper** كان بيفضل أول الطابور ويأخّر الباقي | تأخير تأكيد دفعات حقيقية | بعد أي خطأ بيتعلّم `last_reconciled_at` فيتأجّل وبيكمل الباقي. |
| 8 | **Limiter الـ webhook كان بيحسب كل الطلبات** (حتى الحقيقية) بالـ IP | لو IP مشترك (proxy) أو هجوم طلبات مزورة ⇒ Kashier نفسها تاخد 429 | بيحسب بس الطلبات المرفوضة (400/401). التسليمات الحقيقية (200/409/5xx) مبتستهلكش الحد. |
| 9 | **مفيش طريقة لمراجعة `review_required`** غير الـ shell | حالات مالية معلّقة بدون متابعة | 3 endpoints للأدمن (تحت). |
| 10 | **الـ unique indexes ممكن تتبني بعد ما السيرفر يبدأ يستقبل** | double click = payment مزدوج | السيرفر بيستنى `Model.init()` قبل `listen`. |
| 11 | **MongoDB standalone** (مفيش transactions) ⇒ أول webhook حقيقي هيفشل | دفع من غير اشتراك | فحص عند التشغيل: في production السيرفر بيقف برسالة واضحة. |
| 12 | **مفيش graceful shutdown** | deploy وسط transaction لـ webhook | معالجة `SIGTERM/SIGINT` بتقفل الـ server وتستنى الطلبات الشغالة، + log لـ `unhandledRejection`. |
| 13 | الـ frontend: حالة `refunded` كانت بتظهر كـ "قيد التأكيد" وبدون زر إعادة الشراء | لخبطة للطالب | رسالة صحيحة + زر "إعادة المحاولة". |
| 14 | `.gitignore` مكانش فيه `ngrok` و`.env.*` (التوثيق السابق قال إنه اتعدل بس مكانش) | تسريب أسرار | اتضاف + `.env.example`. |

## 2) Endpoints الأدمن الجديدة (role = admin)

| Method | Path | الوظيفة |
|--------|------|---------|
| GET | `/api/payments/admin/review_queue?page=&limit=` | الدفعات اللي `review_required = true` (مع السبب والطالب والكورس). |
| POST | `/api/payments/admin/:id/resolve_review` body: `{ "note": "..." }` | يقفل بند المراجعة (بيسجّل مين وإمتى وليه). |
| POST | `/api/payments/admin/:id/reconcile` | يعمل مطابقة فورية مع Kashier بدون cooldown (للدفعات الناجحة بيفحص الاسترداد). |

## 3) الملفات

**معدّلة:** `src/services/payment.service.js`, `src/controllers/payment.controller.js`, `src/routes/payment.router.js`, `src/validators/payment.validator.js`, `src/middleware/rate_limit.middleware.js`, `src/models/payment.js`, `src/config/db.js`, `src/server.js`, `public/assets/js/app.js`, `package.json`, `.gitignore`, `tests/payment.service.test.js`, `tests/helpers/fake_models.js`

**جديدة:** `tests/payment.webhook_limiter.test.js`, `.env.example`, `docs/PAYMENT_HARDENING_ROUND3.md`

مفيش تغيير في عقود الـ API الحالية للطلاب ولا أسماء الحقول. الحقول الجديدة في `Payment` (`review_resolved_at`, `review_resolved_by`, `review_note`) اختيارية.

## 4) النشر

1. انسخ الملفات فوق المشروع، `npm install`، ثم `npm test` و`npm run check`.
2. تأكد إن `MONGO_URL` على replica set (Atlas مثلًا). السيرفر هيرفض يشتغل في production غير كده.
3. اضبط `TRUST_PROXY` على عدد الـ proxies الفعلي (مثلًا `1` على Render/Heroku). الافتراضي `loopback` مناسب لـ ngrok المحلي بس.
4. الـ sweeper متجدول كل 10–15 دقيقة: `npm run payments:sweep` (الفترات التدريجية بتتعامل مع الباقي تلقائيًا).
5. راجع `/api/payments/admin/review_queue` يوميًا.

## 5) تنبيه أمني مهم

الـ ZIP اللي رفعته فيه **`.env` حقيقي** وملف **`ngrok`** (32MB). اعتبر كل المفاتيح فيه مكشوفة وغيّرها كلها (Kashier, Mongo, JWT, Bunny, باسورد الأدمن)، ولا ترفع الـ ZIP تاني بدونهم. الـ ZIP المسلَّم مفيهوش `.env`.

## 6) حدود التحقق (بصراحة)

- `npm test`: **203 اختبار نجح** (كان 192) و`npm run check` نجح على 87 ملف. الـ routes اتجرّبت فعليًا: الأدمن بدون login ⇒ 401، payload ناقص ⇒ 400، توقيع مزوّر ⇒ 401.
- اختبارات الـ service على **قاعدة بيانات وهمية في الذاكرة**، مش MongoDB ولا Kashier حقيقي. شغّل `npm run test:payment:real-db` عندك قبل النشر.
- **اتحقق منه في TEST mode:** (أ) معاملة `REVERSED` (لو Kashier بترجّع `totalRefundedAmount` فعلًا معاها، النتيجة نفسها). (ب) هل `data.amount` في webhook الاسترداد هو مبلغ الاسترداد ولا مبلغ الطلب (الكود بيتعامل مع الحالتين، بس الاسترداد الجزئي لو اتبعت بمبلغ الطلب هيتقرا كلي).

## 7) قرارات عندك

- **الاسترداد الجزئي**: الوصول بيفضل ويتعلّم للمراجعة (غيّره في `apply_reversal_event` لو سياستك مختلفة).
- **`maxFailureAttempts: 1`** و**`saveCard: "optional"`** في `create_kashier_session`: قرار منتج.

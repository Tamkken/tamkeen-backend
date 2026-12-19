# EduAI — تقوية Payment API (الجولة الرابعة)

المراجع: توثيق Kashier الرسمي (Webhooks, Webhook payloads, Order reconciliation, Payment reason codes, Payment sessions, Going live, Rate limits) + مقارنة بممارسات الـ webhooks المعروفة في الصناعة (dedupe جوه نفس الـ transaction، الاعتماد على الحالة مش ترتيب الأحداث، reconciliation دوري).

## 0) الخلاصة بصراحة

بعد 3 جولات، **منطق الفلوس نفسه (الاشتراك، الاسترداد، التكرار، السباقات) سليم**. مراجعة الكود سطر بسطر ومقارنته بالتوثيق مالقتش فيه ثغرة حرجة جديدة. اللي لقيته والجولة دي بتصلحه هو **صلابة وتشغيل**: حاجات بتظهر وقت الضغط أو وقت وقوع Kashier أو يوم الإطلاق.

## 1) اللي اتغيّر

| # | المشكلة | الأثر | الإصلاح |
|---|---------|-------|---------|
| 1 | **حدث موقّع بيترفض بـ 409 من غير أي أثر**: لو الـ rules رفضت حدث (مثلًا نفس الـ `transactionId` ظهر على order تاني)، الـ controller بيرد 409، وKashier بتعتبره "اتسلّم" ومبتعيدش المحاولة. فالحدث بيختفي ومفيش غير الـ log. | حركة فلوس موجودة في داشبورد Kashier بس، ومحدش في فريقك يعرف. | الـ payment بيتعلّم `review_required` بسبب `webhook_not_applied:...` والرفض بيتسجل في `payment_webhook_events` تحت اسم `pay:not_applied` (اسم منفصل عشان ميحجزش مفتاح الـ audit لتسليم صحيح بعد كده). |
| 2 | **الـ sweeper بيكمل على Kashier وهي واقعة**: كل صف بيستنى timeout + إعادة محاولة (حوالي 20 ثانية). حتى 150 صف (3 مجموعات × 50) × حوالي 20 ثانية = حوالي 50 دقيقة في أسوأ حالة. | تشغيلات cron بتتراكم فوق بعض وبتفضل تضرب API واقع. | **circuit breaker**: بعد 5 أخطاء متتالية من النوع "Kashier مش متاحة" (شبكة/5xx/429/مفاتيح مرفوضة) بيقف، والصفوف اللي ماوصلهاش تفضل مستحقة للتشغيلة الجاية. + **ميزانية وقت** 4 دقايق. الملخص فيه `stopped_reason`. |
| 3 | **تشغيلان متداخلان للـ sweeper** (تشغيلة بطيئة + الجدولة الجاية، أو تشغيل يدوي) بيشتغلوا على نفس الدفعات. | شغل مكرر وضغط زيادة على Kashier (النتيجة نفسها صحيحة لأن كل حاجة idempotent). | **lease lock** على MongoDB (`job_locks`): التشغيلة التانية بتتخطى برسالة واضحة. القفل بينتهي لوحده لو التشغيلة وقعت. |
| 4 | **مفاتيح Kashier مرفوضة (401/403)** كانت بتتعامل كخطأ عادي وبتتعاد. التوثيق نفسه بيقول إن **IP allow-list للـ Secret Key** من أشهر أسباب توقف الدفع يوم الإطلاق. | رسالة عامة "502" ومفيش حاجة تدلّك على السبب. | بدون إعادة محاولة، و log مميز `[KASHIER AUTH ERROR]` فيه التلميح (المفتاح/الصلاحية/الـ IP). |
| 5 | **429 من Kashier** كان بيطلع 502. التوثيق بيقول back off و retry على 429 و 5xx. | رسالة غلط (مش "مشغول"). | بيحترم `Retry-After` (بحد أقصى ثانيتين) + jitter، والنتيجة النهائية 503. الـ POST (إنشاء session) لسه مبيتعادش أبدًا. |
| 6 | **`fetch` بيتبع redirects** افتراضيًا. | لو Kashier (أو حد في الطريق) رجّع redirect، ممكن الـ Secret Key تتبعت لـ host تاني. | `redirect: "error"` على كل طلبات Kashier. |
| 7 | **الـ transaction من غير write concern صريح**. | failover للـ primary بعد الـ commit مباشرة ممكن يرجّع دفعة اتأكدت. | `readConcern: snapshot` + `writeConcern: majority` + `readPreference: primary` + `maxCommitTimeMS: 10s` على الـ transactions. واتصال Mongo: `serverSelectionTimeoutMS: 10s`, `socketTimeoutMS: 45s`, `w: majority`, حجم pool. لو مفيش primary متاح، الـ webhook بيرد 5xx بعد 10 ثواني (فـ Kashier بتعيد المحاولة) بدل ما يعلّق. |
| 8 | **`to_minor_units` كانت بتقبل `[350]` و `"0x15e"` (hex) و `true` (= 1 جنيه) و `null`/`""` (= 0)** لأنها بتعتمد على `Number()`. | **صلابة بس، مش اختراق**: القيم دي جاية من webhook موقّع أو رد Kashier عبر TLS. | بتقبل أرقام و نص عشري عادي بس، بحد أقصى قرشين (`350.004` مرفوض). |
| 9 | أكواد الـ 3-D Secure الوسيطة (`CARD_ENROLLED`, `ACS_SUCCESS`, `AUTHENTICATION_SUCCESSFUL`, `AUTHENTICATION_ATTEMPTED`) و `k_4` (wallet) لو جت مع `FAILURE` كانت بتقفل المحاولة "فشل". | الطالب يبدأ من جديد وممكن يدفع مرتين. | بتتعامل كـ "نتيجة مجهولة" (زي `k_timeout`) والمطابقة تقرر. |
| 10 | **مفيش security headers ولا `no-store`**: ردود الدفع فيها رابط checkout وحالة الدفع. | ممكن تتخزن في cache متصفح/proxy. | `Cache-Control: no-store` على `/api/payments`، و `X-Content-Type-Options`, `X-Frame-Options: DENY`, `Referrer-Policy`, و HSTS في production، وإخفاء `x-powered-by`. **من غير CSP عمدًا** (الـ frontend بيحمّل Google Fonts و Bunny، وسياسة غلط هتكسر الموقع). |
| 11 | **الـ webhook العام بيقبل body لحد 1MB** من أي حد من غير تسجيل دخول. | الـ payload الحقيقي حوالي 1KB. | حد 32KB على `/api/payments` (413 فوقه). |
| 12 | **أخطاء إعداد مش بتبان غير لما طالب يدفع**: webhook path غلط، redirect path غلط، production على test mode، `TRUST_PROXY` مش مضبوط. | الدفع ميتأكدش من غير أي error. | تحذيرات `[KASHIER CONFIG WARNING]` عند الإقلاع (لا بتوقّف السيرفر، لأن proxy ممكن يعمل rewrite). |
| 13 | `.env.example` — التوثيق السابق قال إنه اتضاف، **بس مكنش موجود في الـ ZIP**. | | اتضاف. |

## 2) حاجات فحصتها واتأكدت إنها **مش** مشكلة (عشان متضيّعش وقت)

- **توقيع الـ webhook** مطابق للتوثيق حرفيًا (ترتيب أبجدي لـ `signatureKeys`، HMAC-SHA256، **Payment API Key** مش الـ Secret Key، hex، ترميز قيم فقط).
- **`APPROVED` مقبول في المطابقة ومرفوض في الـ webhook** مقصود: التوثيق بيقول إنه بيظهر في خطوة الـ 3DS الوسيطة، فمنطقي يتقبل بس لما الـ order نفسه `CAPTURED`.
- **الرد 409 على الـ duplicate** صح: Kashier بتعتبر 200 و 409 "اتسلّم".
- **CSRF على `create_payment`**: الـ cookies `SameSite=lax` فمفيش cookie بتتبعت في POST من موقع تاني.
- **الـ frontend مبيثقش في الـ redirect أبدًا**: بيسأل السيرفر عن الحالة (والتوثيق بيحذّر إن `paymentSuccess` والـ query string ممكن يتزوّروا).
- **سرعة الرد على الـ webhook**: مسار الـ webhook مفيهوش أي نداء شبكة لـ Kashier، بس transaction قصيرة على الـ DB. والرد بعد الـ commit (مش قبله) هو الأسلم هنا لأنه مفيش queue دائم. قرار الـ queue تحت.

## 3) الملفات

**معدّلة:** `src/services/payment.service.js`, `src/utils/kashier_order_reconciliation.js`, `src/utils/kashier_response_codes.js`, `src/app.js`, `src/server.js`, `src/config/db.js`, `src/config/kashier.js`, `scripts/reconcile_pending_payments.js`, `package.json` (سطر الـ test بس), `tests/payment.service.test.js`

**جديدة:** `src/middleware/security.middleware.js`, `src/models/job_lock.js`, `src/utils/job_lock.js`, `tests/kashier_money_parsing.test.js`, `tests/job_lock.test.js`, `tests/payment.http_hardening.test.js`, `.env.example`, `docs/PAYMENT_HARDENING_ROUND4.md`

مفيش تغيير في عقود الـ API ولا أسماء الحقول ولا الـ models الحالية. مفيش dependencies جديدة (`package-lock.json` زي ما هو).

## 4) النشر

1. انسخ الملفات فوق المشروع، `npm test` و `npm run check`.
2. السيرفر عند أول تشغيل هيبني collection `job_locks` لوحده.
3. الـ cron زي ما هو (`npm run payments:sweep`). دلوقتي آمن تجدوله كل 10 دقايق. الـ exit code بقى `1` لو Kashier واقعة (`stopped_reason = provider_unavailable`) فمراقبتك تشوفه.
4. اضبط `TRUST_PROXY` وراقب أول إقلاع في production: أي سطر `[KASHIER CONFIG WARNING]` معناه إعداد غلط محتمل.
5. **قبل الإطلاق الحقيقي** (من قائمة Going live عند Kashier): أنشئ live secret key، **وأضف الـ egress IP بتاع السيرفر في الـ allow-list**، واتأكد من صلاحياته (إنشاء sessions + قراءة الـ orders؛ اسم صلاحية القراءة بالظبط مش واضح في التوثيق، فجرّب `GET /v3/payment/orders` بالمفتاح الـ live)، وأنشئ webhook للـ live mode، وجرّب دفعة صغيرة حقيقية وبعدها refund.

## 5) تنبيه أمني (تاني)

الـ ZIP اللي رفعته فيه **`.env` حقيقي** وملف **`ngrok`**. ده تنبيه الجولة الرابعة على نفس الموضوع. اعتبر كل المفاتيح مكشوفة وغيّرها: Kashier (Payment API Key + Secret Key)، Mongo، JWT_SECRET، Bunny، باسورد الأدمن. الـ ZIP المسلَّم مفيهوش `.env` ولا `ngrok`.

## 6) حدود التحقق (بصراحة)

- `npm test`: **232 اختبار نجح** (كان 203)، و`npm run check` نجح.
- الاختبارات الجديدة **اتجرّبت على الكود الأصلي وفشلت فعلًا** (5 أموال، 7 HTTP/إعداد، 9 service)، يعني بتكتشف المشاكل القديمة مش بس بتعدي.
- اتجرّب webhook بحجم وشكل payload Kashier الرسمي عبر الـ HTTP الكامل: genuine ⇒ 200، إعادة ⇒ 409، توقيع مزوّر ⇒ 401، مبلغ معدّل ⇒ 401.
- **ما اتجرّبش**:
  - **MongoDB حقيقي**: كل الاختبارات على قاعدة بيانات وهمية في الذاكرة. خيارات الـ transaction الجديدة (`snapshot` + `majority`) ولوجيك قفل الـ upsert اتكتبوا على سلوك MongoDB المعروف، لكن **مش متجرّبين عليه هنا**. شغّل `npm run test:payment:real-db` قبل النشر.
  - **Kashier حقيقي** (حتى test mode).
- **لسه مجهول**: شكل payload أحداث الاسترداد. صفحة التوثيق بتعرض مثال `pay` بس، فسؤال "`data.amount` في الاسترداد هو مبلغ الاسترداد ولا الطلب" محتاج تجربة في TEST mode (الكود بيتعامل مع الحالتين).
- **تغطية البحث**: قريت صفحات Kashier الرسمية المذكورة فوق، ومكتبة مفتوحة المصدر للتحقق من توقيع Kashier (للمقارنة)، وإرشادات الصناعة للـ webhooks. **مراجعتش كود GitHub لتكاملات Kashier تانية** ولا StackOverflow بشكل منفصل.

## 7) قرارات عندك (مخدتهاش بدالك)

- **الاسترداد الجزئي**: الوصول بيفضل ويتعلّم للمراجعة (`apply_reversal_event`).
- **`maxFailureAttempts: 1`** و **`saveCard: "optional"`** (قرار منتج، اتذكروا قبل كده).
- **`enable3DS: true`**: مثال Kashier الرسمي فيه الحقل ده، وطلبنا مش بيبعته. مغيّرتوش لأني مش عارف قيمته الافتراضية وملقتش في التوثيق إنه مطلوب. اسأل Kashier أو جرّبه في test mode.
- **queue دائم للـ webhooks** (تخزين الحدث الخام الأول ومعالجته بعدين): مش لازم بالحجم الحالي. يبقى منطقي لو الحجم كبر.
- **Rate limiter في الذاكرة**: لو شغّلت أكتر من instance، الحدود هتبقى لكل instance. ساعتها استخدم Redis store.
- **لوحة Admin**: الـ 3 endpoints موجودين (review_queue, resolve_review, reconcile) بس الـ frontend لسه بيعرض "لا يوجد Admin Payments API حاليًا" في `app.js`.

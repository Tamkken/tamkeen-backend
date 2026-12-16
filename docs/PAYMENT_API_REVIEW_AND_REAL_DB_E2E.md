# EduAI — مراجعة Payment API واختبار Kashier E2E

## نتيجة المراجعة

مسار الدفع الموجود مبني بشكل جيد في أساسه: سعر الكورس يُقرأ من قاعدة البيانات وليس من طلب الطالب، ويتم إنشاء Payment قبل توجيه الطالب إلى Kashier، ولا يتم إنشاء Subscription إلا بعد وصول Webhook موثّق. كما أن تحديث Payment وإنشاء Subscription يتمان داخل MongoDB Transaction واحدة، مع فهارس تمنع تكرار الاشتراك وربط معاملة واحدة بأكثر من Payment.

التعديلات التي تمت في هذه المراجعة:

1. تصحيح `merchantRedirect`؛ يتم تطبيع الرابط باستخدام `URL.toString()` بعد التحقق منه، بما يحافظ على بنيته كرابط HTTPS صالح ويحوّل المسافات والمحارف غير الآمنة إلى صيغة URL سليمة. لا تستخدم `encodeURIComponent` للرابط كاملًا؛ لأنه يحوّله إلى نص مثل `https%3A%2F%2F...` ويرفضه Kashier كعنوان URL غير صالح. يجب أن تبقى قيمة `KASHIER_MERCHANT_REDIRECT_URL` في `.env` رابط HTTPS عاديًا غير مُرمّز، والكود يتولى الترميز الآمن.
2. إزالة طلب HTTP الإضافي إلى Kashier من داخل Webhook. بعد التحقق من HMAC باستخدام Payment API Key، يتم مطابقة `merchantOrderId` و`amount` و`currency` مع Payment المحلي، ثم حفظ النتيجة. هذا يمنع انتظار اتصال خارجي قبل إقرار Webhook.
3. إبقاء تحديث Payment وإنشاء Subscription داخل MongoDB Transaction واحدة. أخطاء قاعدة البيانات الحقيقية تظل قابلة لإعادة المحاولة من Kashier.
4. معالجة ردود Webhook حسب تعليمات Kashier: `200` فارغ للحدث المعالج، و`409` فارغ للحدث المكرر أو التعارض الدائم الذي تم تسجيله في Log السيرفر. لا يُعاد JSON body مع `409`.
5. ضبط أكواد النجاح طبقًا لمرجع Kashier الحالي: `0` و`00` و`11` و`16` و`APPROVED_AUTO` و`APPROVED_PENDING_SETTLEMENT` و`k_6`. لا يقبل النظام `APPROVED` لأنه قد يظهر في خطوة 3DS وسيطة، ولا يقبل `K_6` لأن الأكواد حساسة لحالة الأحرف.
6. تسجيل الحالات التي لا تطابق Payment محفوظًا، أو التي يختلف فيها المبلغ/العملة، أو التي تحمل كود نجاح غير نهائي، في سجلات السيرفر.
7. تقوية سكريبت قاعدة البيانات: Student A فقط هو الذي يكمل Checkout الناجح؛ Student B يظل لديه Payment بحالة `pending` ولا يحصل على Subscription أو وصول للكورس.
8. بعد نجاح الدفع الحقيقي، يتحقق الاختبار من MongoDB مباشرةً أن `provider_transaction_id` ومفتاح `transactionId:SUCCESS` موجودان في `processed_webhook_events`، ثم يتحقق من وجود Subscription واحدة ومنح الوصول للدرس.
9. إضافة اختبار يثبت أن `status=SUCCESS` مع `transactionResponseCode=APPROVED` لا يغيّر Payment إلى `succeeded` ولا ينشئ Subscription.
10. تعديل سكريبت الاتصال التشخيصي بـKashier لاستخدام صيغة `merchantRedirect` نفسها، وإضافة اختبارات وحدة للتحقق من بقاء `merchantRedirect` رابطًا صالحًا بعد تطبيع الرابط باستخدام `URL.toString()` وأكواد الاستجابة.

## ما الذي يُسجّل عند استقبال Webhook؟

يحفظ المشروع حاليًا `transactionId:status` داخل `Payment.processed_webhook_events` لمنع معالجة الحدث مرتين، ويحفظ `provider_transaction_id` عند المعالجة. هذا كافٍ لاختبار أن حدث النجاح عولج، لكنه **ليس** Webhook audit log مستقلًا ولا يحتفظ بنسخة JSON كاملة من كل حدث. كما أن أحداث `PENDING` والأحداث غير الخاصة بالدفع يتم تجاهلها بعد التحقق من توقيعها، ولا تُضاف إلى هذا الحقل.

## تشغيل الفحوصات

```bash
npm test
npm run check
```

## اختبار Kashier الحقيقي في TEST Mode

يجب أن يكون API شغالًا في Terminal أول:

```bash
npm run dev
```

تأكد أن إعداد `KASHIER_WEBHOOK_URL` يشير إلى عنوان HTTPS عام يصل إلى نفس مسار Webhook في هذا السيرفر. يمكن أن يكون السيرفر محليًا خلف نفق HTTPS أثناء الاختبار، لكن لا تستخدم `localhost` كعنوان Kashier.

في Terminal ثانٍ شغّل:

```bash
RUN_EDUAI_REAL_DB_PAYMENT_E2E=true E2E_ALLOW_REAL_DB_WRITES=true npm run test:payment:real-db
```

السكريبت يحتاج القيم التالية في `.env`، ولا يجب كتابة قيمها داخل المستند أو مشاركتها:

- `MONGO_URL`
- `ADMIN_EMAIL` و`ADMIN_PASSWORD`
- `JWT_SECRET`
- `KASHIER_MODE=test`
- `KASHIER_PAYMENT_API_KEY` و`KASHIER_SECRET_KEY` و`KASHIER_MID`
- `KASHIER_MERCHANT_REDIRECT_URL` و`KASHIER_WEBHOOK_URL`
- `E2E_EXPECTED_DB_NAME` — اسم قاعدة البيانات فقط، وليس MongoDB URI

تسلسل الاختبار:

1. يتحقق من أن قاعدة البيانات المختارة تطابق `E2E_EXPECTED_DB_NAME` وليست Production، ويتأكد أنها تدعم Replica Set أو mongos.
2. يسجل دخول الأدمن الحالي، ثم ينشئ Teacher وStudent A وStudent B وكورسات ودروسًا وسجلات دفع فريدة.
3. ينشئ Payment مستقلًا لكل طالب، ويطبع رابط Checkout الخاص بـStudent A فقط.
4. افتح رابط Student A واستخدم بيانات الاختبار الرسمية المقدمة من Kashier في TEST Mode فقط. لا تستخدم بطاقة أو بيانات بنكية حقيقية. اترك Student B دون دفع.
5. بعد رجوعك للـTerminal، ينتظر السكريبت Webhook، ثم يقرأ Payment مباشرة من MongoDB ويتأكد من تسجيل معرّف معاملة Kashier ومفتاح الحدث.
6. يتحقق من Subscription واحدة فعالة لـStudent A، وأن الدرس المدفوع أصبح متاحًا له، بينما Student B لا يملك Subscription ولا يستطيع فتح الدرس.
7. يختبر إعادة إرسال Webhook الناجح، ويرفض التكرار دون إنشاء Subscription ثانية.
8. ينشئ رابطًا ثانيًا لسيناريو دفع مرفوض في TEST Mode، ويتأكد من أن Payment لا تنشئ Subscription ولا تفتح الدرس، ثم يختبر إمكانية بدء محاولة جديدة بعد تأكيد الفشل.

مهلة انتظار Webhook اختيارية، والافتراضي خمس دقائق:

```env
E2E_PAYMENT_WEBHOOK_TIMEOUT_MS=300000
```

يسمح السكريبت بقيمة من 30000 إلى 900000 ميلي ثانية. السجلات التي ينشئها الاختبار تبقى في قاعدة البيانات ولا تُحذف تلقائيًا. لا تشغّله على Production.

## حدود يجب استكمالها قبل الاعتماد التجاري الكامل

- الكود الحالي يعالج Webhook من نوع `pay` فقط. أحداث `refund` و`partial_refund` و`void` و`reversal` يتم التحقق من توقيعها ثم تجاهلها؛ لذلك لا يتم إلغاء أو تعديل Subscription تلقائيًا عند رد المبلغ أو عكس المعاملة. يلزم تحديد سياسة الوصول بعد الاسترداد ثم تنفيذها واختبارها قبل الاعتماد التجاري.
- لا توجد مجموعة Webhook audit مستقلة تحتفظ بكامل payload وسجل محاولات التسليم؛ الموجود حاليًا هو مفتاح منع التكرار داخل Payment مع سجلات تشغيلية في السيرفر.
- حالات reconciliation أو النتيجة غير المحسومة ليست مطبقة في Payment model الحالي، والسكريبت يطبعها ضمن known gaps.
- يجب تشغيل سيناريو Kashier الحقيقي في حساب TEST الخاص بالمشروع للتأكد من أن المبلغ الوارد في Webhook يطابق قيمة `Payment.amount` كما هو متوقع من بيئة التاجر. عند أي اختلاف يرفض النظام التفعيل بدل التخمين أو تفعيل اشتراك بمبلغ غير مطابق.

## نتائج التحقق التي نُفذت في بيئة المراجعة

- `npm run check`: نجح على 62 ملف JavaScript.
- اختبارات التوقيع والـvalidators وصيغة `merchantRedirect` وأكواد نتائج الدفع: نتيجة المراجعة السابقة 18/18؛ بعد إصلاح طريقة الترميز، أُضيف اختبار لحالة الرابط الكامل والرموز والمسافات.
- `npm test`: نجح 95 اختبارًا، وتعذر تحميل اختبارين فقط لغياب `mongoose` و`express` في بيئة المراجعة بعد انتهاء مهلة تثبيت الحزم. لم تكن هاتان نتيجتي Assertion فاشلتين؛ كانتا خطأَي تحميل اعتماديات.
- لم يتم تشغيل Checkout خارجي أو تلقي Webhook حقيقي على قاعدة بيانات المشروع من بيئة المراجعة. لذلك لا أزعم أن اختبار Kashier الحقيقي اكتمل هنا؛ شغّل سكريبت `test:payment:real-db` في بيئة المشروع لإثبات الاتصال الفعلي.

## مراجع Kashier الرسمية

- Create Payment Session: https://developers.kashier.io/docs/api-reference/payment-sessions/createPaymentSession
- Get Payment Session: https://developers.kashier.io/docs/api-reference/payment-sessions/getPaymentSession
- Webhooks and signature verification: https://developers.kashier.io/docs/webhooks
- Webhook payloads: https://developers.kashier.io/docs/webhooks/payloads
- Payment reason codes: https://developers.kashier.io/docs/accept-payments/payment-reason-codes

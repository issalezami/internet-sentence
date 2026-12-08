# The Internet Sentence — جملة الإنترنت

العالم كله يكتب جملة واحدة، والكلمة تبدأ من دولارين ($2 / $5 / $10). 25 لغة، وكل دول العالم، وأعلام، وموسيقى، ومشاركة على كل المنصات.

نفس أدوات مشروع **One Million Promises**: Cloudflare Worker واحد + D1 + KV + Cron + Paddle + GitHub.

## البنية

| الطبقة | الاختيار |
|---|---|
| الموقع | `public/` — صفحة واحدة (HTML + JS) فيها التصميم الكامل و25 لغة |
| الخادم | **Cloudflare Worker** واحد (`worker/index.ts`) يقدّم الموقع والـ API تحت `/api/*` |
| قاعدة البيانات | **Cloudflare D1** (`sentence-db`) — منشأة ومجهّزة في حسابك |
| الكاش | **Cloudflare KV** (`sentence-cache`) — للإحصائيات |
| مهمة دورية | Cron كل ساعة يقفل الطلبات غير المدفوعة الأقدم من يوم |
| الدفع | **Paddle Billing** (Merchant of Record) — يدفع لحسابك في عُمان ويتكفل بالضرائب |
| النشر | GitHub ← Cloudflare Workers Builds (كل push ينشر تلقائيًا) |

## كيف يمشي الدفع

1. الزائر يكتب كلمته → `POST /api/orders` يفحص الكلمة ويحفظ طلبًا معلّقًا ويرجع `orderId` و`priceId` الصحيح للفئة.
2. تفتح نافذة Paddle بالسعر من الكتالوج، ومعها `order_id`.
3. Paddle يرسل `transaction.completed` إلى `/api/paddle/webhook` **موقّعًا** (HMAC-SHA256).
4. الـ Worker يتحقق من التوقيع، ومن أن السعر المدفوع هو سعر فئة الطلب نفسه، ثم يكتب الكلمة ويعطيها رقمها.
5. المتصفح يسأل `GET /api/orders/:id` كل ثانيتين حتى تظهر الكلمة، ثم يحتفل ويعرض أزرار المشاركة.

جرّبت محليًا: كلمة بـ $5 ← رقم 2؛ نفس الـ webhook مرتين ← نفس الرقم؛ محاولة دفع $2 لكلمة ذهبية ← مرفوضة؛ webhook بدون توقيع ← مرفوض.

## الـ API

| المسار | الوظيفة |
|---|---|
| `GET /api/config` | مفاتيح Paddle العامة ودولة الزائر |
| `GET /api/sentence?limit=40` / `?after=N` | آخر الكلمات / الجديد بعد رقم N (التحديث الحي كل 4 ثوانٍ) |
| `GET /api/stats` | العدادات، أكثر الدول، الكلمات الذهبية اليوم |
| `POST /api/orders` | إنشاء طلب |
| `GET /api/orders/:id` | حالة الطلب |
| `POST /api/paddle/webhook` | من Paddle فقط (موقّع) |
| `POST /api/admin/hide` | إخفاء كلمة مسيئة (بمفتاح `ADMIN_TOKEN`) |
| `GET /w/:رقم` | رابط المشاركة لكل كلمة، مع صورة المعاينة |
| `/terms` `/privacy` `/refund` | الصفحات القانونية التي يطلبها Paddle |

إخفاء كلمة:
```bash
curl -X POST https://<موقعك>/api/admin/hide -H "Authorization: Bearer <ADMIN_TOKEN>" -d '{"number":12}'
# للإرجاع: '{"number":12,"hidden":false}'
```

## المتغيرات في Cloudflare (Settings → Variables and Secrets)

**نص عادي (Text):**
- `PADDLE_ENV` = `sandbox` للتجربة، `production` للإطلاق
- `PADDLE_CLIENT_TOKEN` = من Paddle → Developer Tools → Authentication → Client-side token
- `PADDLE_PRICE_2` و `PADDLE_PRICE_5` و `PADDLE_PRICE_10` = معرّفات الأسعار (`pri_…`)
- `SITE_URL` = رابط موقعك (اختياري، يأخذ الرابط الحالي إن تركته فارغًا)
- `CONTACT_EMAIL` = إيميل التواصل الظاهر أسفل الموقع وفي الصفحات القانونية

**سرّي (Secret):**
- `PADDLE_WEBHOOK_SECRET` = من Paddle → Notifications → الـ webhook → Secret key
- `ADMIN_TOKEN` = نص عشوائي طويل (لإخفاء الكلمات)
- `IP_SALT` = نص عشوائي طويل

## محليًا

```bash
npm install
cp .dev.vars.example .dev.vars      # قيم تجريبية
npm run db:local
npm run dev                          # http://localhost:8787
```

## قبل الإطلاق
- [ ] سياسة الكلمات: `isWordAllowed()` في `worker/index.ts`.
- [ ] الكلمة رقم 1 هي `Once` باسمك من عُمان. لتغييرها: `UPDATE words SET word='…' WHERE number=1;`
- [ ] أقل سعر $2 لأن رسوم Paddle (5% + 50 سنت) كانت تأكل نصف الدولار. Paddle يطلب التواصل معه للمنتجات الأقل من $10: اطلب سعرًا خاصًا.

## تسجيل تبرّع (يظهر في صفحة /transparency)

```bash
curl -X POST https://internet-sentence.issalezami.workers.dev/api/admin/donation \
  -H "Authorization: Bearer $ADMIN_TOKEN" \
  -d '{"donated_at":"2027-01-05","cause":"water","org":"اسم الجهة كما في الإيصال","amount_cents":12000,"receipt_url":"https://رابط-الإيصال"}'
```

`cause` واحد من: water, disaster, health, hunger, education, refugees. المبلغ بالسنت (12000 = 120 دولار). رابط الإيصال يجب أن يبدأ بـ https.

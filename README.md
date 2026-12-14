# The Internet Sentence — جملة الإنترنت

العالم كله يكتب جملة واحدة: كل زائر يضيف كلمة.

- الكلمة العادية مجانية، واحدة لكل جهاز.
- الكلمة الكبيرة $5، والذهبية $10. الدفع مرة واحدة عبر Creem.
- الأرقام 1 و100 و1,000 و10,000 و100,000 و1,000,000 محجوزة لكلمات ذهبية مدفوعة.
- الموقع بـ 25 لغة و6 ثيمات، وفيه صوت وبحث وخريطة ومشاركة.
- لوحة إدارة، وشركاء، وروابط هدايا.

## البنية

| الطبقة | الاختيار |
|---|---|
| الموقع | `public/`: الصفحة الرئيسية (`app.js`)، الجملة الكاملة (`sentence.js`)، الإدارة (`admin.js`)، والترجمات (`i18n.js`) |
| الخادم | Cloudflare Worker واحد. `worker/index.ts` يوجّه الطلبات إلى `worker/routes/*`، والمنطق في وحدات (الجدول أدناه) |
| قاعدة البيانات | Cloudflare D1 (`sentence-db`)، والترحيلات في `worker/migrations` |
| الكاش | ذاكرة كل نسخة من الخادم + KV لصفحات الجملة المكتملة، مخزّنة بحسب نسخة كل صفحة |
| المباشر | Durable Object `Presence` (WebSocket): عدد المتواجدين، ومع `LIVE_PUSH=on` يدفع رقم النسخة الجديدة |
| مهمة كل ساعة | إغلاق الطلبات غير المدفوعة، وسؤال Creem عن الطلبات التي لم يصلها إشعار، وتطبيق سياسة الاحتفاظ |
| الدفع | Creem (Merchant of Record)، صفحة دفع مستضافة |
| النشر | GitHub ← Cloudflare Workers Builds (الدفع إلى `main` ينشر تلقائياً) |

### وحدات الخادم

| الملف | المسؤولية |
|---|---|
| `config.ts` | الأسعار والحدود والدول واللغات (مصدر واحد) |
| `numbering.ts` | المقاعد الذهبية والرقم التالي، داخل SQL |
| `moderation.ts` | قواعد الكلمة والاسم (NFC، الأحرف كما يراها الناس، الكلمات المسيئة، الروابط) |
| `cache.ts` | النسخة، سجل التغييرات، الإجمالي من `country_counts`، صفحات الجملة، النظرة العامة |
| `payments.ts` | جلسة الدفع وتوقيع Creem، سجل الأحداث، الاسترداد والنزاعات، المطابقة |
| `security.ts`, `turnstile.ts` | الأجهزة، التحقق البشري، حدود المعدل، جلسات الإدارة، سجل الإدارة، فحص الإعدادات |
| `partners.ts` | الشركاء وروابط الهدايا |
| `search.ts`, `share.ts`, `admin.ts`, `presence.ts` | البحث، روابط `/w/123`، أرقام الإدارة، المتواجدون والدفع المباشر |

## الأوامر

```bash
npm ci                    # من نسخة نظيفة
npm run typecheck         # أنواع الخادم
npm test                  # اختبارات الوحدات + التكامل (Worker حقيقي + D1 محلية جديدة، بلا شبكة)
npm run test:e2e          # اختبارات المتصفح على خادم محلي (يحتاج Chromium: npx playwright install chromium)
npm run perf              # نموذج التكلفة: صفوف D1 وعمليات KV لكل 1,000 زيارة
node scripts/check-i18n.mjs        # كل الترجمات بـ 25 لغة
node scripts/check-migrations.mjs  # الترحيلات المطبّقة لم تتغير
npm run dev               # تشغيل محلي
```

> ⚠️ لا تشغّل `npm run deploy` على الإنتاج. هو يطبّق الترحيلات البعيدة، وقاعدة الإنتاج طُبّقت عليها الترحيلات يدوياً. راجع `docs/OPERATIONS.md`.

GitHub Actions (`.github/workflows/ci.yml`) يشغّل كل الفحوص على كل دفع، بلا أسرار وبلا نشر.

## الـ API

| المسار | الوظيفة |
|---|---|
| `GET /api/config` | الإعدادات العامة + دولة الزائر + هل استخدم كلمته المجانية |
| `GET /api/sentence?limit=50` | آخر الكلمات + `total` + `version` + `next` |
| `GET /api/sentence?since=V` | ما تغيّر بعد النسخة V: كلمات جديدة في أي مكان، و`removed`، و`reset` (`?after=N` باقٍ للصفحات القديمة) |
| `GET /api/stats`, `/api/overview`, `/api/chunk/:p[?v=]`, `/api/search` | العدادات، الخريطة، صفحات الجملة (مخزّنة بنسختها)، البحث |
| `POST /api/free` | كلمة مجانية (جهاز + Turnstile + حدود) |
| `POST /api/orders` | طلب دفع يعيد `checkoutUrl` لصفحة Creem (مع `checkoutKey` لمنع الطلب المزدوج) |
| `GET /api/orders/:id` | `state`: pending / stuck / failed / completed / refunded / partially_refunded / disputed |
| `POST /api/creem/webhook` | من Creem فقط (موقّع بـ `creem-signature`، ومسجّل في `payment_events`) |
| `GET /api/invite/:code`, `POST /api/invite/redeem` | روابط الهدايا |
| `POST /api/admin/login` / `logout`، و`GET /api/admin/*` | الإدارة (جلسة HttpOnly + CSRF) |
| `GET /w/:رقم` | رابط مشاركة كلمة |

## مستندات

- `docs/OPERATIONS.md`: الأسرار والبيئات، الترحيلات، سياسة الاحتفاظ، النسخ الاحتياطي، وحماية الإدارة.
- `docs/PERFORMANCE.md`: القياسات قبل وبعد، وخطة اختبار التحمّل، والخطط القادمة.
- `CHANGELOG.md`: التغييرات، مع فصل إعادة الهيكلة عن تغييرات السلوك.

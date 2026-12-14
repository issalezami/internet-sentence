// Admin dashboard. The password is sent once to log in; the server answers with an HttpOnly session cookie
// (2 hours, page scripts cannot read it) and a CSRF token that goes with every change. The password is never stored.
const $ = (id) => document.getElementById(id);
const fmt = (n) => Number(n || 0).toLocaleString('en-US');
const usd = (n) => { const v = Number(n || 0); return '$' + v.toLocaleString('en-US', { minimumFractionDigits: Number.isInteger(v) ? 0 : 2, maximumFractionDigits: 2 }); };
const flag = (cc) => (cc === 'XX' ? '🌍' : cc && /^[A-Z]{2}$/.test(cc) ? String.fromCodePoint(...[...cc].map((c) => 0x1f1a5 + c.charCodeAt(0))) : '');
const country = (() => { try { const d = new Intl.DisplayNames(['ar'], { type: 'region' }); return (cc) => (cc === 'XX' ? 'غير معروفة' : d.of(cc) || cc); } catch { return (cc) => cc; } })();

let csrf = '';
let lastNumber = null, query = '';

async function api(path, opts = {}) {
  const write = opts.method && opts.method !== 'GET';
  if (write && !csrf) csrf = (await api('/admin/csrf')).csrf;   // e.g. the dashboard opened in a new tab
  const r = await fetch('/api' + path, { ...opts, credentials: 'same-origin', headers: { ...(opts.headers || {}), ...(write ? { 'x-csrf': csrf } : {}), 'content-type': 'application/json' } });
  const body = await r.json().catch(() => ({}));
  if (!r.ok) { const e = new Error(body.error || String(r.status)); e.status = r.status; throw e; }
  return body;
}

function showLogin(msg = '') {
  $('app').hidden = true; $('loginBox').hidden = false;
  $('loginErr').textContent = msg; $('pw').value = ''; $('pw').focus();
}
function loginMessage(e) {
  if (e.status === 429) return 'محاولات خاطئة كثيرة. انتظر 15 دقيقة ثم حاول.';
  if (e.message === 'admin_not_configured') return 'لم تُضبط كلمة مرور قوية بعد: ضع ADMIN_PAGE_PASSWORD (12 حرفاً على الأقل) في Cloudflare.';
  if (e.message === 'session_expired') return 'انتهت الجلسة (ساعتان). سجّل الدخول من جديد.';
  if (e.status === 401) return 'كلمة المرور غير صحيحة.';
  return 'تعذّر الاتصال. حاول مرة أخرى.';
}

$('loginForm').onsubmit = async (ev) => {
  ev.preventDefault();
  const password = $('pw').value.trim();
  $('pw').value = '';
  try {
    const r = await fetch('/api/admin/login', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password }) });
    const body = await r.json().catch(() => ({}));
    if (!r.ok) { const e = new Error(body.error || String(r.status)); e.status = r.status; throw e; }
    csrf = body.csrf;
    await load();
  } catch (e) { csrf = ''; showLogin(loginMessage(e)); }
};
$('logout').onclick = async () => { try { await api('/admin/logout', { method: 'POST' }); } catch {} csrf = ''; showLogin(); };
$('refresh').onclick = () => load().catch(handle);
$('searchForm').onsubmit = (ev) => { ev.preventDefault(); query = $('q').value.trim(); loadWords(true).catch(handle); };
$('more').onclick = () => loadWords(false).catch(handle);

function handle(e) { if (e.status === 401 || e.status === 429) { csrf = ''; showLogin(loginMessage(e)); } else alert('حدث خطأ: ' + e.message); }

// What needs a person: payment problems from the summary and required settings from /admin/health.
// Optional settings are not warnings. The latest admin actions are a separate, neutral line.
const SETTING_AR = {
  TURNSTILE_SECRET: 'مفتاح Turnstile السري غير موجود (Secret).',
  TURNSTILE_SITE_KEY: 'مفتاح Turnstile العام غير موجود (Text).',
  CREEM_API_KEY: 'مفتاح Creem API غير موجود (Secret).',
  CREEM_LIVE: 'مفتاح Creem تجريبي (creem_test_): ضع المفتاح الحقيقي في CREEM_API_KEY لتقبل دفعات حقيقية.',
  CREEM_WEBHOOK_SECRET: 'سر Creem Webhook غير موجود (Secret).',
  CREEM_PRODUCT_5: 'رقم منتج الكلمة الكبيرة ($5) في Creem غير موجود (Text).',
  CREEM_PRODUCT_10: 'رقم منتج الكلمة الذهبية ($10) في Creem غير موجود (Text).',
  IP_SALT: 'IP_SALT قصير أو غير موجود: اجعله Secret من 32 حرفاً عشوائياً أو أكثر.',
  ADMIN_PAGE_PASSWORD: 'كلمة مرور الإدارة أقصر من 16 حرفاً: غيّر ADMIN_PAGE_PASSWORD (Secret) إلى 16 حرفاً أو أكثر.',
  ADMIN_TOKEN: 'المتغير القديم ADMIN_TOKEN ما زال موجوداً: احذفه من Cloudflare (ADMIN_PAGE_PASSWORD يكفي).',
  RL_WRITE: 'حدّ الطلبات للكتابة غير مفعّل.',
  RL_LOOKUP: 'حدّ الطلبات للبحث غير مفعّل.',
  TURNSTILE_SECRET_VALID: 'Cloudflare يرفض مفتاح Turnstile السري: انسخ المفتاح السري الجديد من Turnstile وضعه في TURNSTILE_SECRET.',
};
async function renderAlerts(p = {}) {
  const items = [];
  if (p.duplicatePayments) items.push(`${fmt(p.duplicatePayments)} دفع مكرر لكلمة واحدة — استرده من Creem.`);
  if (p.disputed) items.push(`${fmt(p.disputed)} نزاع بنكي — الكلمة موقوفة حتى يُحسم.`);
  if (p.partiallyRefunded) items.push(`${fmt(p.partiallyRefunded)} استرداد جزئي — الكلمة باقية.`);
  if (p.unmatched) items.push(`${fmt(p.unmatched)} حدث من Creem لم يطابق أي طلب — راجع سجلات Worker.`);
  try {
    const h = await api('/admin/health');
    for (const c of h.checks.filter((c) => !c.ok && !c.optional)) items.push(SETTING_AR[c.key] || `${c.key}: ${c.note}`);
  } catch {}
  const box = $('alerts');
  box.classList.toggle('ok', !items.length);
  if (!items.length) items.push('كل الإعدادات المطلوبة سليمة ✓');
  box.hidden = false;
  box.replaceChildren();
  if (items.length) {
    const h = document.createElement('h3'); h.textContent = box.classList.contains('ok') ? 'فحص الإعدادات' : 'يحتاج انتباهك';
    const ul = document.createElement('ul');
    for (const t of items) { const li = document.createElement('li'); li.textContent = t; ul.append(li); }
    box.append(h, ul);
  }
  try {
    const a = await api('/admin/audit');
    const NAMES = { login: 'دخول', login_failed: 'محاولة دخول خاطئة', logout: 'خروج', hide: 'إخفاء', restore: 'إرجاع', partner_create: 'شريك جديد', invite_create: 'رابط هدية', invite_revoke: 'إلغاء رابط' };
    const line = $('auditLine');
    line.textContent = 'آخر إجراءات الإدارة: ' + (a.entries.slice(0, 5).map((e) => {
      const at = new Date(e.at).toLocaleString('ar-OM', { timeZone: 'Asia/Muscat', dateStyle: 'short', timeStyle: 'short' });
      return `${NAMES[e.action] || e.action}${e.target ? ' ' + e.target : ''} (${at})`;
    }).join(' · ') || '—');
    line.hidden = false;
  } catch {}
}

async function load() {
  const s = await api('/admin/summary');
  $('loginBox').hidden = true; $('app').hidden = false;
  renderSummary(s);
  await Promise.all([loadWords(true), loadPartners()]);
}

function card(k, v, sub = '', cls = '') {
  const d = document.createElement('div'); d.className = 'card ' + cls;
  d.innerHTML = '<div class="k"></div><div class="v"></div><div class="s"></div>';
  d.children[0].textContent = k; d.children[1].textContent = v; d.children[2].textContent = sub;
  return d;
}

function renderSummary(s) {
  const w = s.words, m = s.money;
  const pill = $('envPill');
  pill.textContent = s.payEnv === 'live' ? 'الدفع: حقيقي' : 'الدفع: تجريبي';
  pill.className = 'pill ' + (s.payEnv === 'live' ? 'live' : 'test');

  $('wordCards').replaceChildren(
    card('كلمات في الجملة', fmt(w.visible), `آخر رقم #${fmt(w.last)}`),
    card('اليوم', fmt(w.today), 'كلمة جديدة (بتوقيت عُمان)'),
    card('الدول', fmt(w.countries)),
    card('ذهبية', fmt(w.gold), '$10', 'gold'),
    card('كبيرة', fmt(w.big), '$5', 'mint'),
    card('مجانية', fmt(w.free)),
    card('محذوفة', fmt(w.hidden), 'إخفاء أو استرداد'),
    card('ذهبية مهداة', fmt(w.gifted), 'من روابط الهدايا'),
  );
  $('moneyCards').replaceChildren(
    card('إجمالي المبيعات', usd(m.gross), `${fmt(m.orders)} عملية دفع`, 'gold'),
    card('المُسترد', usd(m.refunded), `${fmt(m.refunds)} استرداد`),
    card('الصافي قبل الرسوم', usd(m.net)),
    card('رسوم Creem (تقديري)', usd(m.fees)),
    card('المتوقع وصوله لك', usd(m.payout), 'تقديري', 'mint'),
    card('مبيعات اليوم', usd(m.today)),
    card('دفع لم يكتمل', fmt(s.abandoned7d), 'آخر 7 أيام'),
  );
  renderAlerts(s.payments);
  chart($('chartWords'), s.days, 'words', fmt, '');
  chart($('chartUsd'), s.days, 'usd', usd, 'usd');

  const box = $('countries');
  box.replaceChildren(...(s.countries.length ? s.countries : [{ country: '', n: 0 }]).map((c) => {
    const d = document.createElement('div');
    const a = document.createElement('span'); a.textContent = c.country ? `${flag(c.country)} ${country(c.country)}` : 'لا توجد كلمات بعد';
    const b = document.createElement('span'); b.className = 'ltr'; b.textContent = c.country ? fmt(c.n) : '';
    d.append(a, b); return d;
  }));
}

function chart(el, days, key, f, cls) {
  const max = Math.max(1, ...days.map((d) => d[key]));
  el.replaceChildren(...days.map((d) => {
    const col = document.createElement('div'); col.className = 'col'; col.title = `${d.day}: ${f(d[key])}`;
    const num = document.createElement('div'); num.className = 'num'; num.textContent = d[key] ? f(d[key]) : '';
    const bar = document.createElement('div'); bar.className = 'bar ' + cls; bar.style.height = (d[key] / max) * 80 + '%';
    const lbl = document.createElement('div'); lbl.className = 'lbl'; lbl.textContent = d.day.slice(8);
    col.append(num, bar, lbl); return col;
  }));
}

async function loadWords(reset) {
  if (reset) { lastNumber = null; $('rows').replaceChildren(); }
  const p = new URLSearchParams();
  if (query) p.set('q', query);
  if (lastNumber) p.set('before', lastNumber);
  const { words } = await api('/admin/words?' + p);
  for (const w of words) $('rows').append(row(w));
  if (words.length) lastNumber = words.at(-1).number;
  $('more').hidden = words.length < 50 || /^#?\d+$/.test(query);
  if (reset && !words.length) {
    const tr = document.createElement('tr'); const td = document.createElement('td'); td.colSpan = 7; td.textContent = 'لا توجد نتائج';
    tr.append(td); $('rows').append(tr);
  }
}

function row(w) {
  const tr = document.createElement('tr'); if (w.hidden) tr.className = 'off';
  const cell = (text, cls = '') => { const td = document.createElement('td'); td.className = cls; td.textContent = text; tr.append(td); return td; };
  cell('#' + fmt(w.number), 'ltr');
  cell(w.word, 'word');
  cell(w.handle ? '@' + w.handle : '—', 'hide-sm ltr');
  cell(`${flag(w.country)} ${w.country}`);
  const type = cell('', 'hide-sm');
  const tag = document.createElement('span');
  tag.className = 'tag ' + (w.tier === 10 ? 'gold' : w.tier === 5 ? 'big' : '');
  tag.textContent = w.tier === 10 ? 'ذهبية' : w.tier === 5 ? 'كبيرة' : 'مجانية';
  type.append(tag);
  if (w.gifted) { const g = document.createElement('span'); g.className = 'tag gold'; g.textContent = 'مهداة'; type.append(' ', g); }
  if (w.refunded) { const r = document.createElement('span'); r.className = 'tag red'; r.textContent = 'مُستردة'; type.append(' ', r); }
  cell(new Date(w.created_at).toLocaleString('ar-OM', { timeZone: 'Asia/Muscat', dateStyle: 'short', timeStyle: 'short' }), 'hide-sm');
  const act = cell('');
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = w.hidden ? '' : 'danger';
  btn.textContent = w.hidden ? 'إرجاع' : 'حذف';
  if (w.refunded) { btn.disabled = true; btn.title = 'كلمة مُستردة: لا تُرجع'; }
  btn.onclick = async () => {
    const hide = !w.hidden;
    if (hide && !confirm(`حذف الكلمة #${w.number} «${w.word}» من الجملة؟\nيمكنك إرجاعها لاحقاً من هنا.`)) return;
    btn.disabled = true;
    try {
      await api('/admin/hide', { method: 'POST', body: JSON.stringify({ number: w.number, hidden: hide }) });
      w.hidden = hide ? 1 : 0;
      tr.replaceWith(row(w));
      api('/admin/summary').then(renderSummary).catch(() => {});
    } catch (e) { btn.disabled = false; if (e.message === 'refunded') alert('هذه الكلمة مُستردة ولا يمكن إرجاعها.'); else handle(e); }
  };
  act.append(btn);
  return tr;
}

// A session from earlier in the last 2 hours still works after a reload.
load().catch((e) => showLogin(e.status === 401 ? '' : loginMessage(e)));

// ───────── partners (influencers): share link /?ref=slug, gift links /?invite=CODE ─────────
const SITE = location.origin;
const giftUrl = (code) => `${SITE}/?invite=${code.slice(0, 5)}-${code.slice(5)}`;
const refUrl = (slug) => `${SITE}/?ref=${slug}`;
const day = (iso) => new Date(iso).toLocaleDateString('ar-OM', { timeZone: 'Asia/Muscat', day: 'numeric', month: 'short' });

function linkRow(label, url) {
  const d = document.createElement('div'); d.className = 'link';
  const l = document.createElement('span'); l.className = 'lab'; l.textContent = label;
  const c = document.createElement('code'); c.textContent = url;
  const b = document.createElement('button'); b.type = 'button'; b.className = 'small'; b.textContent = 'نسخ';
  b.onclick = async () => { try { await navigator.clipboard.writeText(url); b.textContent = 'تم النسخ ✓'; setTimeout(() => (b.textContent = 'نسخ'), 1500); } catch { prompt('انسخ الرابط:', url); } };
  d.append(l, c, b); return d;
}
function showNewLinks(name, slug, invite) {
  const box = $('newLinks'); box.hidden = false;
  const h = document.createElement('div'); h.textContent = `روابط ${name}:`; h.style.fontWeight = '700';
  const n = document.createElement('p'); n.className = 'note';
  n.textContent = `رابط الهدية يرسل للمشهور فقط، ويعمل مرة واحدة حتى ${day(invite.expiresAt)}. رابط النشر يضعه لمتابعيه، ويُحسب به أثره.`;
  box.replaceChildren(h, linkRow('رابط الهدية 🎁', giftUrl(invite.code)), linkRow('رابط النشر', refUrl(slug)), n);
  box.scrollIntoView({ behavior: 'smooth', block: 'center' });
}

$('partnerForm').onsubmit = async (ev) => {
  ev.preventDefault();
  $('pErr').textContent = '';
  const name = $('pName').value.trim(), slug = $('pSlug').value.trim().toLowerCase();
  try {
    const r = await api('/admin/partners', { method: 'POST', body: JSON.stringify({ name, slug }) });
    $('pName').value = ''; $('pSlug').value = '';
    showNewLinks(name, r.slug, r.invite);
    await loadPartners();
  } catch (e) {
    if (e.message === 'slug_taken') $('pErr').textContent = 'هذا المعرّف مستخدم لشخص آخر. اختر معرّفاً مختلفاً.';
    else if (e.message === 'bad_partner') $('pErr').textContent = 'المعرّف: حروف إنجليزية صغيرة وأرقام و- أو _ فقط (2 إلى 32).';
    else handle(e);
  }
};

async function loadPartners() {
  const { partners, invites, now } = await api('/admin/partners');
  const box = $('partners');
  if (!partners.length) { const p = document.createElement('p'); p.className = 'note'; p.textContent = 'لا يوجد مشاهير بعد. أنشئ أول رابط من النموذج أعلاه.'; box.replaceChildren(p); return; }
  box.replaceChildren(...partners.map((p) => {
    const card = document.createElement('div'); card.className = 'partner';
    const head = document.createElement('div'); head.className = 'head';
    const t = document.createElement('strong'); t.textContent = p.name;
    const sl = document.createElement('span'); sl.className = 'ltr'; sl.dir = 'ltr'; sl.style.color = 'var(--muted)'; sl.textContent = '?ref=' + p.slug;
    const newBtn = document.createElement('button'); newBtn.type = 'button'; newBtn.className = 'small'; newBtn.textContent = 'رابط هدية جديد';
    newBtn.onclick = async () => { newBtn.disabled = true; try { const r = await api('/admin/invites', { method: 'POST', body: JSON.stringify({ partner: p.slug }) }); showNewLinks(p.name, p.slug, r.invite); await loadPartners(); } catch (e) { newBtn.disabled = false; handle(e); } };
    const left = document.createElement('div'); left.append(t, ' ', sl);
    head.append(left, newBtn);
    const nums = document.createElement('div'); nums.className = 'nums';
    for (const [k, v] of [['زيارات', fmt(p.visits)], ['كلمات جلبها', fmt(p.words)], ['مبيعات', `${usd(p.usd)} (${fmt(p.sales)})`]]) {
      const s = document.createElement('span'); const b = document.createElement('b'); b.className = 'ltr'; b.textContent = v; s.append(k + ': ', b); nums.append(s);
    }
    card.append(head, nums, linkRow('رابط النشر', refUrl(p.slug)));
    for (const i of invites.filter((x) => x.partner === p.slug)) {
      const row = document.createElement('div'); row.className = 'inv';
      const c = document.createElement('code'); c.textContent = i.code.slice(0, 5) + '-' + i.code.slice(5);
      const st = document.createElement('span');
      let open = false;
      if (i.used_at) st.textContent = `✅ استُخدم: «${i.word ?? ''}» #${fmt(i.word_number)}`;
      else if (i.revoked) st.textContent = '⛔ ملغى';
      else if (i.expires_at <= now) st.textContent = `⌛ انتهى ${day(i.expires_at)}`;
      else { st.textContent = `🎁 لم يُستخدم · حتى ${day(i.expires_at)}`; open = true; }
      row.append(c, st);
      if (open) {
        const cp = document.createElement('button'); cp.type = 'button'; cp.className = 'small'; cp.textContent = 'نسخ الرابط';
        cp.onclick = async () => { try { await navigator.clipboard.writeText(giftUrl(i.code)); cp.textContent = 'تم ✓'; } catch { prompt('انسخ الرابط:', giftUrl(i.code)); } };
        const rv = document.createElement('button'); rv.type = 'button'; rv.className = 'small danger'; rv.textContent = 'إلغاء';
        rv.onclick = async () => { if (!confirm('إلغاء رابط الهدية هذا؟ لن يعمل بعد الآن.')) return; try { await api('/admin/invites/revoke', { method: 'POST', body: JSON.stringify({ code: i.code }) }); await loadPartners(); } catch (e) { handle(e); } };
        const g = document.createElement('span'); g.style.display = 'flex'; g.style.gap = '6px'; g.append(cp, rv); row.append(g);
      }
      card.append(row);
    }
    return card;
  }));
}

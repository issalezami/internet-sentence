// The Internet Sentence — live site. Talks to the Worker API (/api/*) and Paddle checkout.
import { audio, unlockAudio, startMusic, stopMusic, blip, fanfare, sparkle } from './music.js';
import { KEYS, TR, EXTRA, RTL, NAME_LABEL, BAD_HANDLE, FREE_KEYS, FREE_T, THEME_NAMES, ONLINE_LABEL, ANON_LABEL, HOVER_GOLD, MORE_KEYS, MORE_T, SENT_KEYS, SENT_T, SEAT_KEYS, SEAT_T, GIFT_KEYS, GIFT_T, BOT_BLOCKED, ORDER_KEYS, ORDER_T, TYPE_KEYS, TYPE_T } from './i18n.js';
import { ensureFlags } from './flags.js';
ensureFlags();
import { LEGAL_NAV } from './legal-nav.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const fmt = (n) => Number(n || 0).toLocaleString('en-US');
const store = { get: (k) => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch {} } };

const REGIONS = 'AD AE AF AG AI AL AM AO AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BW BY BZ CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GT GU GW GY HK HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG US UY UZ VA VC VE VG VI VN VU WF WS XK YE YT ZA ZM ZW'.split(' ');
// 'XX' = country unknown (the server couldn't tell it from the connection): a globe instead of a flag.
const flag = (c) => (c === 'XX' ? '🌍' : c && c.length === 2 ? String.fromCodePoint(...c.toUpperCase().split('').map((ch) => 127397 + ch.charCodeAt(0))) : '');
const PADDLE_LOCALES = new Set(['ar', 'da', 'de', 'en', 'es', 'fr', 'it', 'ja', 'ko', 'nl', 'no', 'pl', 'pt', 'ru', 'sv', 'tr', 'zh-Hans', 'cs', 'hu', 'uk', 'id', 'th', 'vi']);

const S = {
  lang: 'en', t: {}, tier: 0, freeUsed: false, country: 'XX', draft: '', words: [], total: 0, stats: null, cfg: null,
  mine: null, orderId: null, busy: false, paddleReady: false,
};

// ───────── language ─────────
function pickLang() {
  // The legal pages link back with ?lang=xx so the visitor keeps their language.
  const fromUrl = new URLSearchParams(location.search).get('lang');
  if (fromUrl && TR[fromUrl]) return fromUrl;
  const saved = store.get('lang');
  if (saved && TR[saved]) return saved;
  for (const l of navigator.languages || [navigator.language || 'en']) {
    const base = l.toLowerCase().split('-')[0];
    if (TR[base]) return base;
    if (base === 'tl') return 'fil';
  }
  return 'en';
}
function setLang(lang) {
  S.lang = TR[lang] ? lang : 'en';
  store.set('lang', S.lang);
  const t = {};
  KEYS.forEach((k, i) => (t[k] = TR[S.lang][i] ?? TR.en[i]));
  Object.assign(t, EXTRA.en, EXTRA[S.lang] || {});
  t.nameLabel = NAME_LABEL[S.lang] || NAME_LABEL.en;
  const fr = FREE_T[S.lang] || FREE_T.en;
  FREE_KEYS.forEach((k, i) => (t[k] = fr[i] ?? FREE_T.en[i]));
  t.themeNames = THEME_NAMES[S.lang] || THEME_NAMES.en;
  t.badHandle = BAD_HANDLE[S.lang] || BAD_HANDLE.en;
  t.hover = HOVER_GOLD[S.lang] || HOVER_GOLD.en;
  const more = MORE_T[S.lang] || MORE_T.en;
  MORE_KEYS.forEach((k, i) => (t[k] = more[i] ?? MORE_T.en[i]));
  const sent = SENT_T[S.lang] || SENT_T.en;
  SENT_KEYS.forEach((k, i) => (t[k] = sent[i] ?? SENT_T.en[i]));
  const seat = SEAT_T[S.lang] || SEAT_T.en;
  SEAT_KEYS.forEach((k, i) => (t[k] = seat[i] ?? SEAT_T.en[i]));
  t.botBlocked = BOT_BLOCKED[S.lang] || BOT_BLOCKED.en;
  const typ = TYPE_T[S.lang] || TYPE_T.en;
  TYPE_KEYS.forEach((k, i) => (t[k] = typ[i] ?? TYPE_T.en[i]));
  const ord = ORDER_T[S.lang] || ORDER_T.en;
  ORDER_KEYS.forEach((k, i) => (t[k] = ord[i] ?? ORDER_T.en[i]));
  const gift = GIFT_T[S.lang] || GIFT_T.en;
  GIFT_KEYS.forEach((k, i) => (t[k] = gift[i] ?? GIFT_T.en[i]));
  // Keep "#1,003" in one piece inside right-to-left sentences (otherwise it shows as "1,003#").
  for (const k of ['goalNext', 'msYou', 'imgLine', 'msWaiting', 'msTake', 'msBecomes']) t[k] = t[k].replace(/#\{([nm])\}/g, '\u2066#{$1}\u2069');
  $('handleLabel').textContent = t.nameLabel;
  t.tiers = [t.tier1, t.tier2, t.tier3];
  t.notes = [t.note1, t.note2, t.note3];
  S.t = t;
  renderThemeBtn();
  $('onlineLabel').textContent = ONLINE_LABEL[S.lang] || ONLINE_LABEL.en;
  const dir = RTL.includes(S.lang) ? 'rtl' : 'ltr';
  document.documentElement.lang = S.lang;
  $('root').dir = dir;
  document.querySelectorAll('[data-t]').forEach((el) => (el.textContent = t[el.dataset.t] ?? ''));
  $('h1a').textContent = t.h1a;
  $('h1b').textContent = t.h1b;
  document.title = t.brand;
  $('word').placeholder = t.placeholder;
  $('tiers').setAttribute('aria-label', t.tierLabel);
  $('copy').textContent = t.copy;
  renderCountries();
  renderTiers();
  renderSound();
  renderStats();
  renderShare();
  renderEarlier();
  renderLegalLinks();
  $('goalTitle').textContent = t.goalTitle;
  $('gPctL').textContent = t.goalPct.replace('{p}', '').trim();
  $('gCountriesL').textContent = t.goalCountries;
  $('allBtnLabel').textContent = t.seeAll;
  $('simgShare').textContent = t.shareImg;
  $('simgSave').textContent = t.saveImg;
  renderGoal();
}
function renderLegalLinks() {
  const labels = LEGAL_NAV[S.lang] || LEGAL_NAV.en;
  for (const page of ['terms', 'privacy', 'refund']) {
    const a = $('lnk-' + page);
    a.href = S.lang === 'en' || !LEGAL_NAV[S.lang] ? '/' + page : `/${S.lang}/${page}`;
    a.textContent = labels[page];
  }
  $('lnk-pricing').textContent = labels.pricing || 'Pricing';   // the pricing page is English only
}

const names = () => { try { return new Intl.DisplayNames([S.lang], { type: 'region' }); } catch { return null; } };
const cname = (code, dn = names()) => { if (code === 'XX') return ''; try { return dn ? dn.of(code) : code; } catch { return code; } };

function renderLangSelect() {
  const sel = $('lang');
  sel.innerHTML = Object.keys(TR).map((code) => {
    let label = code;
    try { const n = new Intl.DisplayNames([code], { type: 'language' }).of(code); label = n.charAt(0).toLocaleUpperCase(code) + n.slice(1); } catch {}
    return `<option value="${code}">${esc(label)}</option>`;
  }).join('');
  sel.value = S.lang;
  sel.onchange = () => setLang(sel.value);
}
// The country is never chosen: the server reads it from the connection. The page only shows its flag.
function renderCountries() {
  $('hFlag').textContent = flag(S.country);
  renderPreview();
}

// ───────── sentence ─────────
function wordHtml(w, isNew) {
  const cls = ['w', w.tier === 10 ? 't10' : w.tier === 5 ? 't5' : '', MS.has(w.number) ? 'ms' : '', isNew ? 'new' : '', S.mine && S.mine.number === w.number ? 'mine' : ''].join(' ');
  // Gold words can be reached with the keyboard too; the card shows on focus as well as on hover.
  const focus = w.tier === 10 || MS.has(w.number) ? ' tabindex="0"' : '';
  return `<span class="${cls}" data-n="${w.number}"${focus}><span class="fl" aria-hidden="true">${flag(w.country)}</span>${esc(w.word)}</span> `;
}
function renderWords(newFrom = Infinity) {
  const seats = S.stats?.open || [];
  $('words').innerHTML = S.words.map((w, i) => {
    const prev = i ? S.words[i - 1].number : 0;
    const gap = seats.filter((m) => m > prev && m < w.number).map((m) => `<button type="button" class="w seat" data-seat="${m}">#${fmt(m)} ?</button> `).join('');
    return gap + wordHtml(w, w.number >= newFrom);
  }).join('');
  tip.refresh();
  // When the sentence box is shorter than its words (one-screen desktop layout), keep the newest in view.
  const box = $('sentenceBox');
  if (box.scrollHeight > box.clientHeight + 4) box.scrollTop = box.scrollHeight;
  renderGoal();
  // The server says which number comes next (numbers skip milestone seats, so it is not total + 1).
  $('nextNo').textContent = '#' + fmt(S.next ?? latestNo() + 1);
  $('pTotal').textContent = fmt(S.total);
  renderEarlier();
  renderShare();
}
// ───────── the goal: one million words ─────────
const GOAL = 1_000_000;
const MILESTONES = [1, 100, 1000, 10000, 100000, 1000000];
const MS = new Set(MILESTONES);
const MS_LABEL = ['#1', '100', '1K', '10K', '100K', '1M'];
// The bar is logarithmic so every milestone is visible from day one; the percentage beside it is the real one.
const logPos = (n) => Math.min(100, (Math.log10(Math.max(0, n) + 1) / 6) * 100);
const latestNo = () => S.words.at(-1)?.number ?? S.total;
function pctText(total) {
  const p = (total / GOAL) * 100;
  if (p >= 1) return p.toFixed(p >= 10 ? 0 : 1) + '%';
  return new Intl.NumberFormat('en-US', { maximumSignificantDigits: 2 }).format(p) + '%';
}
// Milestone seats are gold only (the server enforces it); the earliest open one goes to the next gold word.
const openSeat = () => S.stats?.open?.[0] || 0;
function takeSeat() {
  S.tier = 10; renderTiers();
  $('addCard').scrollIntoView({ behavior: 'smooth', block: 'center' });
  setTimeout(() => $('word').focus({ preventScroll: true }), 500);
}
function renderGoal() {
  if (!S.t.goalTitle || !$('gCount')) return;
  const total = S.total || 0, last = latestNo();
  $('gCount').textContent = fmt(total);
  $('gPct').textContent = pctText(total);
  $('gCountries').textContent = S.stats ? fmt(S.stats.countries) : '–';
  $('gFill').style.width = Math.max(1.5, logPos(total)) + '%';
  $('gBar').setAttribute('aria-label', `${fmt(total)} / ${fmt(GOAL)}`);
  $('gMarks').innerHTML = MILESTONES.map((m, i) => `<div class="gmark${last >= m ? ' done' : ''}" style="left:${logPos(m)}%"><span>${MS_LABEL[i]}</span></div>`).join('');
  const next = MILESTONES.find((m) => m > last);
  $('gNext').textContent = next ? S.t.goalNext.replace('{n}', fmt(next - last)).replace('{m}', fmt(next)) : '';
  const seat = openSeat();
  $('gSeat').hidden = !seat;
  if (seat) { $('gSeatText').textContent = S.t.msWaiting.replace('{m}', fmt(seat)); $('gSeatBtn').textContent = S.t.msTake.replace('{m}', fmt(seat)); }
}

// ───────── share as image ─────────
// Drawn on a canvas in the site's night colours: the words before, your word large, the words after,
// your flag, name and number, and an invitation. Shared as a file where the phone supports it.
const simg = { key: '', blob: null, url: '', busy: null };
const canShareFiles = (() => { try { return !!navigator.canShare?.({ files: [new File([''], 'x.png', { type: 'image/png' })] }); } catch { return false; } })();
const IMG_FONT = "'Twemoji Country Flags','Space Grotesk','IBM Plex Sans Arabic','Noto Sans','Noto Sans SC','Noto Sans JP','Noto Sans KR','Noto Sans Devanagari','Noto Sans Bengali','Noto Sans Thai',system-ui,sans-serif";
const loadImg = (src) => new Promise((ok) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => ok(null); i.src = src; });
function wrapLines(x, text, maxW) {
  const parts = /\s/.test(text) ? text.split(/(\s+)/) : [...text];
  const lines = []; let cur = '';
  for (const p of parts) { const t = cur + p; if (x.measureText(t.trim()).width > maxW && cur.trim()) { lines.push(cur.trim()); cur = p.trimStart(); } else cur = t; }
  if (cur.trim()) lines.push(cur.trim());
  return lines;
}
async function contextFor(m) {
  const i = S.words.findIndex((w) => w.number === m.number);
  if (i >= 0) return { before: S.words.slice(Math.max(0, i - 2), i), after: S.words.slice(i + 1, i + 3) };
  const r = await fetch(`/api/search?q=${encodeURIComponent('#' + m.number)}`).then((x) => x.json()).catch(() => null);
  const w = r?.results?.[0];
  return { before: w?.before || [], after: w?.after || [] };
}
async function drawShareImage(m, ctx) {
  const W = 1080, H = 1350, c = document.createElement('canvas');
  c.width = W; c.height = H;
  const x = c.getContext('2d');
  try { await Promise.all(["700 80px 'Space Grotesk'", "500 40px 'Space Grotesk'", "700 30px 'Space Mono'", "700 40px 'IBM Plex Sans Arabic'"].map((f) => document.fonts.load(f))); } catch {}
  const rtl = RTL.includes(S.lang) ? 'rtl' : 'ltr';
  const ms = MS.has(m.number);
  const [trophy, crown] = await Promise.all([loadImg('/icons/trophy.webp'), loadImg('/icons/crown.webp')]);
  x.fillStyle = '#16140F'; x.fillRect(0, 0, W, H);
  x.fillStyle = '#211E19'; x.font = `700 150px ${IMG_FONT}`; x.textAlign = 'left';
  [['hello', -30, 210], ['سلام', 700, 1320], ['hola', 760, 190], ['peace', -20, 1330]].forEach(([t, a, b]) => x.fillText(t, a, b));
  x.textAlign = 'center'; x.textBaseline = 'middle'; x.direction = 'ltr';
  try { x.letterSpacing = '8px'; } catch {}
  x.font = "700 28px 'Space Mono',monospace"; x.fillStyle = '#B9B1A3'; x.fillText('THE INTERNET SENTENCE', W / 2 + 18, 104);
  x.fillStyle = '#E0533D'; x.beginPath(); x.arc(W / 2 - 290, 104, 10, 0, 7); x.fill();
  try { x.letterSpacing = '0px'; } catch {}
  x.direction = rtl; x.fillStyle = '#D9D1C2'; x.font = `500 40px ${IMG_FONT}`;
  wrapLines(x, S.t.imgLine.replace('{n}', fmt(m.number)), 900).slice(0, 2).forEach((l, i) => x.fillText(l, W / 2, 190 + i * 54));
  // the card: words before, your word, words after
  const cx = 90, cy = 300, cw = 900, ch = 600;
  if (ms) { const g = x.createLinearGradient(cx, 0, cx + cw, 0); ['#F2C14E', '#F4A7A0', '#8FB8F2', '#9ED9B8'].forEach((col, i) => g.addColorStop(i / 3, col)); x.fillStyle = g; }
  else x.fillStyle = '#F2C14E';
  x.fillRect(cx + 18, cy + 18, cw, ch);
  x.fillStyle = '#F1EADB'; x.fillRect(cx, cy, cw, ch);
  x.direction = 'ltr'; x.fillStyle = '#16140F';
  x.font = "700 30px 'Space Mono',monospace"; x.textAlign = 'left'; x.fillText('#' + fmt(m.number), cx + 40, cy + 52); x.textAlign = 'center';
  const side = (ws, lead) => ws.length ? (lead ? '… ' : '') + ws.map((w) => `${w.word} ${flag(w.country)}`).join('  ') + (lead ? '' : ' …') : '';
  x.globalAlpha = 0.5; x.font = `500 50px ${IMG_FONT}`;
  x.fillText(side(ctx.before, true), W / 2, cy + 130, cw - 80);
  const after = side(ctx.after, false);
  if (after) x.fillText(after, W / 2, cy + ch - 110, cw - 80);
  x.globalAlpha = 1;
  if (!after) { x.fillStyle = '#F2C14E'; x.fillRect(W / 2 - 6, cy + ch - 145, 12, 70); x.fillStyle = '#16140F'; }
  let size = 150; x.font = `700 ${size}px ${IMG_FONT}`;
  while (x.measureText(m.word).width > 700 && size > 60) { size -= 6; x.font = `700 ${size}px ${IMG_FONT}`; }
  const ww = x.measureText(m.word).width, my = cy + ch / 2 + 10;
  if (m.tier === 10 || ms) {
    x.save(); x.translate(W / 2, my); x.rotate(-0.03);
    x.fillStyle = '#F2C14E'; x.fillRect(-ww / 2 - 30, -size * 0.62, ww + 60, size * 1.24);
    x.fillStyle = '#16140F'; x.fillText(m.word, 0, 4); x.restore();
    const ico = ms ? trophy : crown;
    if (ico) { x.save(); x.translate(W / 2 + ww / 2 + 8, my - size * 0.62); x.rotate(0.25); x.drawImage(ico, -55, -70, 110, 110); x.restore(); }
  } else {
    x.fillText(m.word, W / 2, my);
    x.fillStyle = '#F2C14E'; x.fillRect(W / 2 - ww / 2, my + size * 0.5, ww, 12);
  }
  if (ms) {
    const label = m.number === 1 ? S.t.msFirst : `${S.t.msWord} #${fmt(m.number)}`;
    x.font = `700 34px ${IMG_FONT}`; x.direction = rtl;
    const lw = x.measureText(label).width + 60;
    x.fillStyle = '#16140F'; x.fillRect(W / 2 - lw / 2, cy - 30, lw, 60);
    x.fillStyle = '#F2C14E'; x.fillText(label, W / 2, cy + 2);
  }
  // who and where
  x.direction = 'ltr'; x.fillStyle = '#F1EADB'; x.font = `700 56px ${IMG_FONT}`;
  const who = `${flag(m.country)}  ${m.handle ? '@' + m.handle : ''}`.trim();
  x.fillText(who, W / 2, 1000, 960);
  x.fillStyle = '#B9B1A3'; x.font = `500 36px ${IMG_FONT}`; x.direction = rtl;
  x.fillText(cname(m.country), W / 2, 1062);
  // invitation
  x.font = `700 46px ${IMG_FONT}`;
  const cta = S.t.imgCta, tw = Math.min(900, x.measureText(cta).width + 90);
  x.fillStyle = '#E0533D'; x.fillRect(W / 2 - tw / 2 + 10, 1130 + 10, tw, 100);
  x.fillStyle = '#F2C14E'; x.fillRect(W / 2 - tw / 2, 1130, tw, 100);
  x.fillStyle = '#16140F'; x.fillText(cta, W / 2, 1182, 860);
  x.direction = 'ltr'; x.font = "700 32px 'Space Mono',monospace"; x.fillStyle = '#F1EADB';
  x.fillText(siteUrl().replace(/^https?:\/\//, ''), W / 2, 1290);
  return new Promise((ok) => c.toBlob(ok, 'image/png'));
}
async function prepareShareImage() {
  const m = S.mine;
  if (!m || !S.t.imgCta) { $('simg').hidden = true; return; }
  const ctx = await contextFor(m);
  const key = `${m.number}|${S.lang}|${ctx.before.length}|${ctx.after.length}`;
  if (key === simg.key) return;
  if (simg.busy) return simg.busy;
  simg.busy = (async () => {
    const blob = await drawShareImage(m, ctx);
    if (!blob) return;
    if (simg.url) URL.revokeObjectURL(simg.url);
    Object.assign(simg, { key, blob, url: URL.createObjectURL(blob) });
    $('simgPrev').src = simg.url;
    $('simgPrev').alt = S.t.imgLine.replace('{n}', fmt(m.number));
    $('simgShare').hidden = !canShareFiles;
    $('simg').hidden = false;
  })().finally(() => (simg.busy = null));
  return simg.busy;
}
function saveShareImage() {
  if (!simg.url) return;
  const a = document.createElement('a');
  a.href = simg.url; a.download = `the-internet-sentence-${S.mine.number}.png`;
  document.body.appendChild(a); a.click(); a.remove();
}
$('simgSave').addEventListener('click', () => { sparkle(); saveShareImage(); });
$('simgShare').addEventListener('click', async () => {
  sparkle();
  if (!simg.blob) return;
  const file = new File([simg.blob], `the-internet-sentence-${S.mine.number}.png`, { type: 'image/png' });
  const link = `${siteUrl()}/w/${S.mine.number}`;
  try { await navigator.share({ files: [file], text: `${S.t.imgCta} ${link}` }); } catch {}
});

// ───────── word card: who wrote this word, and from where ─────────
// One floating card for the whole sentence, for gold words only. Mouse/pen: shows on hover. Touch: shows on tap.
// Keyboard: shows when a gold word is focused. Handles are user text, so they only ever go in via textContent.
const tip = (() => {
  const el = document.createElement('div');
  el.id = 'wtip'; el.setAttribute('role', 'tooltip'); el.hidden = true;
  el.innerHTML = '<img class="tcr" src="/icons/crown.webp" width="40" height="40" alt=""><span class="tfl"></span><div><div class="tms"></div><bdi class="th"></bdi><div class="tc"></div><div class="tn mono" dir="ltr"></div></div>';
  document.body.appendChild(el);
  let cur = 0, timer = 0, lastPointer = 'mouse', openAtDown = 0;
  const word = (n) => S.words.find((w) => w.number === n);
  function place(target) {
    const r = target.getBoundingClientRect(), tw = el.offsetWidth, th = el.offsetHeight, cx = r.left + r.width / 2;
    const left = Math.min(Math.max(8, cx - tw / 2), innerWidth - tw - 8);
    let top = r.top - th - 14, below = false;
    if (top < 8) { top = r.bottom + 14; below = true; }
    el.style.left = left + 'px'; el.style.top = top + 'px';
    el.style.setProperty('--ax', Math.min(Math.max(16, cx - left), tw - 16) + 'px');
    el.classList.toggle('below', below);
  }
  function show(target) {
    const w = word(+target.dataset.n);
    if (!w) return hide();
    cur = w.number; clearTimeout(timer);
    const ms = MS.has(w.number);
    el.classList.toggle('gold', w.tier === 10 || ms);
    el.classList.toggle('ms', ms);
    el.querySelector('.tms').textContent = ms ? (w.number === 1 ? S.t.msFirst : `${S.t.msWord} #${fmt(w.number)}`) : '';
    el.querySelector('.tcr').src = ms ? '/icons/trophy.webp' : '/icons/crown.webp';
    el.dir = RTL.includes(S.lang) ? 'rtl' : 'ltr';
    el.querySelector('.tfl').textContent = flag(w.country);
    const h = el.querySelector('.th');
    h.textContent = w.handle ? '@' + w.handle : (ANON_LABEL[S.lang] || ANON_LABEL.en);
    h.classList.toggle('anon', !w.handle);
    el.querySelector('.tc').textContent = cname(w.country);
    el.querySelector('.tn').textContent = '#' + fmt(w.number);
    el.hidden = false; place(target);
    requestAnimationFrame(() => el.classList.add('on'));
  }
  function hide() { cur = 0; el.classList.remove('on'); el.hidden = true; }
  const words = $('words');
  words.addEventListener('pointerdown', (e) => { lastPointer = e.pointerType; openAtDown = cur; });
  words.addEventListener('pointerover', (e) => {
    if (e.pointerType === 'touch') return;
    const t = e.target.closest('.w.t10, .w.ms'); if (t) show(t);
  });
  words.addEventListener('pointerout', (e) => {
    if (e.pointerType === 'touch') return;
    const to = e.relatedTarget && e.relatedTarget.closest && e.relatedTarget.closest('.w.t10, .w.ms');
    if (!to) hide();
  });
  words.addEventListener('click', (e) => {              // phones have no hover: tap a word to see it
    if (lastPointer !== 'touch') return;
    const t = e.target.closest('.w.t10, .w.ms'); if (!t) return hide();
    if (openAtDown === +t.dataset.n) return hide();   // second tap on the same word closes it
    show(t); clearTimeout(timer); timer = setTimeout(hide, 4000);
  });
  words.addEventListener('focusin', (e) => { const t = e.target.closest('.w.t10, .w.ms'); if (t) show(t); });
  words.addEventListener('focusout', hide);
  document.addEventListener('pointerdown', (e) => { if (!words.contains(e.target)) hide(); });
  addEventListener('scroll', hide, { passive: true });
  addEventListener('resize', hide);
  addEventListener('keydown', (e) => { if (e.key === 'Escape') hide(); });
  return {
    // The sentence is redrawn on every poll; keep the card on the same word if it's still there.
    refresh() { if (!cur) return; const t = words.querySelector(`[data-n="${cur}"]`); t ? show(t) : hide(); },
  };
})();

function renderEarlier() {
  const before = Math.max(0, S.total - S.words.length);
  $('earlier').textContent = before ? `${S.t.earlier.replace('{n}', fmt(before))} · ${S.t.seeAll} →` : '';
  $('allBtn').hidden = !before && S.total < 50;
}
// The same rules as the server (worker/moderation.ts): NFC form, no spaces, at most 20 letters as people
// see them (graphemes, so an emoji with skin tone or a family counts as one).
const graphemer = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : null;
const letterCount = (s) => (graphemer ? [...graphemer.segment(s)].length : [...s].length);
/** The word being typed, checked: { word, problem } where problem is null, 'oneWord' or 'tooLong'. */
function checkDraft(raw = S.draft) {
  const word = raw.normalize('NFC').trim();
  if (/\s/u.test(word)) return { word, problem: 'oneWord' };
  if (letterCount(word) > 20) return { word, problem: 'tooLong' };
  return { word, problem: null };
}
function renderPreview() {
  const { word, problem } = checkDraft();
  const p = $('preview');
  // The preview shows the word exactly as it will be saved, in the chosen tier's look.
  p.innerHTML = word && !problem ? `<span class="fl" aria-hidden="true">${flag(S.country)}</span>${esc(word)}` : '';
  p.className = 'preview ' + (S.tier === 10 ? 't10' : S.tier === 5 ? 't5' : '');
  if (problem) showError(problem);
  else if (['oneWord', 'tooLong'].includes(S.errKey)) showError(null);
}

// ───────── tiers & button ─────────
const TIER_ICON = { 0: 'dove', 5: 'gem', 10: 'crown' };
const TIER_LIST = [0, 5, 10];
function renderTiers() {
  const t = S.t;
  if (S.invite) return renderGift();
  if (S.freeUsed && S.tier === 0) S.tier = 5;
  $('tiers').innerHTML = TIER_LIST.map((p, i) => {
    const off = p === 0 && S.freeUsed;
    const price = p === 0 ? esc(t.free) : `<span dir="ltr">$${p}</span>`;
    return `<button type="button" class="tier ${p === 10 ? 'gold' : ''} ${p === 0 ? 'free' : ''}" data-tier="${p}" aria-pressed="${p === S.tier}" ${off ? 'disabled' : ''}><img class="ico i3d" src="/icons/${TIER_ICON[p]}.webp" width="160" height="160" alt=""><strong>${price}</strong><span>${esc(p === 0 ? t.tiers[0] : t.tiers[i])}</span></button>`;
  }).join('');
  $('tierNote').textContent = S.tier === 10 && openSeat() ? `🏆 ${t.msBecomes.replace('{m}', fmt(openSeat()))}` : S.tier === 0 ? t.freeNote : S.freeUsed && S.tier === 5 ? t.freeUsed : t.notes[TIER_LIST.indexOf(S.tier)];
  const label = S.tier === 0 ? esc(t.freeAdd) : `${esc(t.add)} \u2066$${S.tier}\u2069`;
  $('addBtn').innerHTML = S.busy ? '…' : `<img class="ico i3d" src="/icons/sparkles.webp" width="160" height="160" alt=""><span>${label}</span>`;
  $('tsBox').hidden = S.tier !== 0 || !S.cfg?.turnstileSiteKey;
  if (S.tier === 0) loadTurnstile();
  renderPreview();
}
/** Gift link mode: no prices, one gold word for free (still behind the bot check). */
function renderGift() {
  const t = S.t;
  S.tier = 10;
  const until = new Date(S.invite.expiresAt).toLocaleDateString(S.lang, { day: 'numeric', month: 'long' });
  $('tiers').innerHTML = `<div class="gift"><img class="ico i3d" src="/icons/crown.webp" width="160" height="160" alt=""><div><strong>${esc(t.giftTitle)}</strong><span>${esc(t.giftSub.replace('{date}', until))}</span></div></div>`;
  $('tierNote').textContent = '';
  $('addBtn').innerHTML = S.busy ? '…' : `<img class="ico i3d" src="/icons/sparkles.webp" width="160" height="160" alt=""><span>${esc(t.giftBtn)}</span>`;
  $('tsBox').hidden = !S.cfg?.turnstileSiteKey;
  loadTurnstile();
  renderPreview();
}
function leaveGift(msgKey) {
  S.invite = null; sessionStorage.removeItem('invite');
  S.tier = S.freeUsed ? 5 : 0;
  renderTiers();
  if (msgKey) showError(msgKey);
}

// ───────── partner links: /?ref=<slug> (counted) and /?invite=<code> (a gift) ─────────
const REF_DAYS = 30;
function currentRef() {
  try { const r = JSON.parse(store.get('ref') || 'null'); return r && Date.now() - r.at < REF_DAYS * 864e5 ? r.slug : null; } catch { return null; }
}
async function readPartnerLinks() {
  const q = new URLSearchParams(location.search);
  const ref = (q.get('ref') || '').toLowerCase();
  if (/^[a-z0-9_-]{1,32}$/.test(ref) && !currentRef()) {          // first partner who brought this browser keeps it
    store.set('ref', JSON.stringify({ slug: ref, at: Date.now() }));
    fetch('/api/hit', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ref }) }).catch(() => {});
  }
  const code = q.get('invite') || sessionStorage.getItem('invite');
  if (q.has('ref') || q.has('invite')) {                            // keep the address clean for sharing
    q.delete('ref'); q.delete('invite');
    history.replaceState(null, '', location.pathname + (q.toString() ? '?' + q : '') + location.hash);
  }
  if (!code) return;
  try {
    const r = await fetch('/api/invite/' + encodeURIComponent(code));
    if (r.ok) { S.invite = { code, expiresAt: (await r.json()).expiresAt }; sessionStorage.setItem('invite', code); }
    else { sessionStorage.removeItem('invite'); S.giftBad = true; }
  } catch {}
}

async function addGiftWord(word, handle) {
  setBusy(true);
  const token = await turnstileToken();
  if (S.cfg?.turnstileSiteKey && !token) { setBusy(false); return showBotError(ts.err || (window.turnstile ? 'no-token' : 'not-loaded')); }
  try {
    const res = await fetch('/api/invite/redeem', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ code: S.invite.code, word, handle, lang: S.lang, turnstile: token }),
    });
    const data = await res.json();
    if (token && window.turnstile) { ts.token = null; window.turnstile.reset(ts.id); }
    if (!res.ok) {
      setBusy(false);
      if (['invite_used', 'invite_expired', 'invite_invalid'].includes(data.error)) return leaveGift('giftBad');
      if (data.error === 'bot_check') return showBotError('srv:' + (data.codes || []).join(','));
      const map = { word_not_allowed: 'badWord', bad_handle: 'badHandle' };
      return showError(map[data.error] || 'payError');
    }
    store.set('handle', handle || '');
    S.invite = null; sessionStorage.removeItem('invite');
    S.tier = S.freeUsed ? 5 : 0;
    wordLanded({ ...data, tier: 10 });
  } catch { setBusy(false); showError('payError'); }
}

$('words').addEventListener('click', (e) => { if (e.target.closest('.seat')) takeSeat(); });
$('gSeatBtn').addEventListener('click', takeSeat);
$('tiers').addEventListener('click', (e) => {
  const b = e.target.closest('[data-tier]');
  if (!b || b.disabled) return;
  S.tier = Number(b.dataset.tier);
  if (S.tier) loadPaddle().catch(() => {});   // warm up the checkout while the visitor types
  renderTiers();
});
$('word').addEventListener('input', (e) => { S.draft = e.target.value; renderPreview(); });

// ───────── stats ─────────
/** Numbers roll up to their new value instead of jumping. */
function countTo(el, to, prefix = '') {
  to = Number(to) || 0;
  const from = Number(el.dataset.v) || 0;
  el.dataset.v = to;
  if (from === to || REDUCED) { el.textContent = prefix + fmt(to); return; }
  const start = performance.now(), dur = 900;
  const step = (now) => {
    const k = Math.min(1, (now - start) / dur), e = 1 - Math.pow(1 - k, 3);
    el.textContent = prefix + fmt(Math.round(from + (to - from) * e));
    if (k < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}
function renderStats() {
  const s = S.stats;
  if (!s) return;
  renderGoal();
  renderTiers();
  if (S.words.length) renderWords();
  countTo($('sWords'), s.total_words);
  countTo($('sCountries'), s.countries);
  countTo($('sGold'), s.gold_words);
  const top = s.topCountries || [];
  $('topBox').hidden = !top.length;
  $('topTitle').textContent = S.t.topCountries.replace(/·.*$/, '').trim();
  const max = top[0]?.words || 1;
  const colors = ['#F2C14E', '#E0533D', '#9ED9B8', '#8FB8F2', '#F4A7A0', '#F1EADB'];
  const dn = names();
  $('top').innerHTML = top.map((k, i) => `<div style="display:flex;flex-direction:column;gap:4px"><div class="row" style="font-size:16px"><span><span style="font-size:20px">${flag(k.country)}</span> ${esc(cname(k.country, dn))}</span><strong dir="ltr">${fmt(k.words)}</strong></div><div class="meter"><div style="width:${Math.round((k.words / max) * 100)}%;background:${colors[i % 6]}"></div></div></div>`).join('');
}

// ───────── share ─────────
// The word this browser remembers as "yours" must still be in the sentence (it may have been removed or refunded).
// Forget it only when the server clearly says it is gone; a network error keeps it.
async function checkMine() {
  const m = S.mine; if (!m) return;
  try {
    const r = await fetch(`/api/chunk/${Math.floor((m.number - 1) / 500)}`);
    if (!r.ok) return;
    const { words = [] } = await r.json();
    if (!words.some((w) => w.number === m.number && w.word === m.word)) { S.mine = null; store.set('mine', ''); }
  } catch {}
}
function siteUrl() { return (S.cfg?.siteUrl || location.origin).replace(/\/$/, ''); }
function renderShare() {
  const t = S.t;
  if (!t.brand) return;
  const mine = S.mine;
  const link = mine ? `${siteUrl()}/w/${mine.number}` : siteUrl();
  const msg = (mine ? t.shareTextMine : t.shareText).replace('{n}', fmt(mine?.number)).replace('{w}', mine?.word ?? '').replace('{total}', fmt(S.total));
  $('shareTitle').textContent = mine ? `${t.shareMine}: “${mine.word}”` : t.shareTitle;
  $('pMine').hidden = !mine;
  if (mine) {
    $('pMineLabel').textContent = `${t.yourNum} · ${flag(S.country)}`;
    $('pMineNo').textContent = `#${fmt(mine.number)} “${mine.word}”`;
  }
  $('msg').textContent = msg;
  $('msgUrl').textContent = link;
  $('mineLink').hidden = !S.mine;
  if (S.mine) { $('mineLink').href = `/sentence#${S.mine.number}`; $('mineLink').textContent = `${S.t.seeMine} →`; }
  prepareShareImage();
  const e = encodeURIComponent;
  const list = [
    ['X', `https://twitter.com/intent/tweet?text=${e(msg)}&url=${e(link)}`, '#F1EADB'],
    ['WhatsApp', `https://wa.me/?text=${e(msg + ' ' + link)}`, '#9ED9B8'],
    ['Facebook', `https://www.facebook.com/sharer/sharer.php?u=${e(link)}`, '#8FB8F2'],
    ['Telegram', `https://t.me/share/url?url=${e(link)}&text=${e(msg)}`, '#8FB8F2'],
    ['Threads', `https://www.threads.net/intent/post?text=${e(msg + ' ' + link)}`, '#F1EADB'],
    ['LinkedIn', `https://www.linkedin.com/sharing/share-offsite/?url=${e(link)}`, '#8FB8F2'],
    ['Reddit', `https://www.reddit.com/submit?url=${e(link)}&title=${e(msg)}`, '#F4A7A0'],
    ['Email', `mailto:?subject=${e(t.brand)}&body=${e(msg + ' ' + link)}`, '#F2C14E'],
  ];
  $('chips').innerHTML = list.map(([n, href, bg]) => `<a class="sh" href="${esc(href)}" target="_blank" rel="noopener" style="background:${bg}">${n}</a>`).join('');
  $('chips').querySelectorAll('a').forEach((a) => a.addEventListener('click', sparkle));
  $('copy').onclick = async () => {
    sparkle();
    // "Copied" only when the browser really copied; otherwise select the link so it can be copied by hand.
    let ok = false;
    try { await navigator.clipboard.writeText(link); ok = true; } catch {}
    if (!ok) {
      const box = $('linkBox');
      if (box) { box.focus(); box.select?.(); }
      $('copy').textContent = S.t.copyHint || S.t.copy;
    } else $('copy').textContent = t.copied;
    setTimeout(() => ($('copy').textContent = S.t.copy), 1800);
  };
}

// ───────── music & sound ─────────
// Everything is synthesised with Web Audio, so there is nothing to download. Browsers only allow
// sound after a tap, so the context is created ("unlocked") on the first tap: the music button,
// or the add-word button (so the fanfare can play when the word lands after payment).
function renderSound() {
  $('sound').setAttribute('aria-pressed', String(audio.on));
  $('eq').hidden = !audio.on;
  $('note').style.display = audio.on ? 'none' : '';
  $('soundLabel').textContent = audio.on ? S.t.soundOn : S.t.soundOff;
}
$('sound').onclick = () => { audio.on ? stopMusic() : startMusic(); renderSound(); };
// Music was on last visit: start again on the first tap anywhere (browsers need that tap).
if (store.get('music') === 'on') {
  const resume = () => { if (!audio.on) { startMusic(); renderSound(); } };
  document.addEventListener('pointerdown', resume, { once: true, capture: true });
}

// ───────── live feed ─────────
function toast(w) {
  const el = $('toast');
  el.hidden = false;
  el.textContent = `${flag(w.country)} ${w.handle ? '@' + w.handle : '#' + fmt(w.number)} ${S.t.justAdded} “${w.word}” · ${S.t.from} ${cname(w.country)}`;
  el.classList.remove('toast'); void el.offsetWidth; el.classList.add('toast');
}
async function loadSentence(attempt = 0) {
  let r = null;
  try { const x = await fetch('/api/sentence?limit=50'); if (x.ok) r = await x.json(); } catch {}
  if (!r?.words) {                    // a passing server error: keep what is shown and try again soon
    if (attempt < 5) setTimeout(() => loadSentence(attempt + 1), 2000 * (attempt + 1));
    return;
  }
  S.words = r.words;
  S.total = r.total ?? S.words.length;
  S.version = r.version;             // the server's sentence version; live updates ask for changes after it
  S.next = r.next;
  renderWords();
}
// Live updates. Polling is the only steady load on the server, so it backs off when the
// sentence is quiet and stops entirely while the tab is hidden.
const POLL_FAST = 4000, POLL_SLOW = 15000;
let pollDelay = POLL_FAST, pollTimer = 0;
function schedulePoll(ms = pollDelay, jitter = 600) {
  clearTimeout(pollTimer);
  if (document.hidden) return; // resumes on visibilitychange
  pollTimer = setTimeout(async () => { await poll(); schedulePoll(); }, ms + Math.random() * jitter);
}
document.addEventListener('visibilitychange', () => {
  if (document.hidden) return clearTimeout(pollTimer);
  pollDelay = POLL_FAST;
  schedulePoll(0);
  loadStats();
});
async function poll() {
  // Old servers (and a first load that failed) have no version: fall back to "after the last number".
  const q = S.version !== undefined ? `since=${S.version}${S.want > S.version ? `&want=${S.want}` : ''}` : `after=${S.words.at(-1)?.number || 0}`;
  try {
    const r = await fetch(`/api/sentence?${q}&limit=50`).then((x) => x.json());
    if (r.reset) return loadSentence();          // too far behind: load the newest words again
    const fresh = (r.words || []).filter((w) => !S.words.some((x) => x.number === w.number));
    const gone = new Set(r.removed || []);
    // Quiet sentence → wait a little longer each time (4 s up to 15 s); changes → back to 4 s.
    pollDelay = fresh.length || gone.size ? POLL_FAST : Math.min(pollDelay + 1500, POLL_SLOW);
    if (r.version !== undefined) S.version = r.version;
    if (r.next !== undefined) S.next = r.next;
    // The server's count is the only count: never add to it here (that counted words twice).
    if (r.total !== undefined) S.total = r.total;
    else S.total += fresh.length;
    if (!fresh.length && !gone.size) { if (r.total !== undefined) renderGoal(); return; }
    // Merge by number: a gold word may land in an earlier milestone seat, not only at the end.
    S.words = S.words.filter((w) => !gone.has(w.number)).concat(fresh).sort((a, b) => a.number - b.number).slice(-50);
    renderWords(fresh.length ? Math.min(...fresh.map((w) => w.number)) : Infinity);
    const w = fresh.at(-1);
    if (w) {
      if (!S.mine || w.number !== S.mine.number) toast(w);
      blip(w.tier);
    }
    if (fresh.some((x) => x.tier === 10)) loadStats();   // an open seat may have been taken
  } catch {}
}
async function loadStats() {
  try {
    const before = (S.stats?.open || []).join();
    S.stats = await fetch('/api/stats').then((x) => x.json());
    renderStats();
    // A gold word took an open milestone seat: it sits back in the sentence, so reload the latest words.
    if (before && before !== (S.stats.open || []).join()) loadSentence();
  } catch {}
}

// ───────── checkout (Paddle) ─────────
function showError(key) {
  S.errKey = key;
  const el = $('err');
  el.hidden = !key;
  el.textContent = key ? S.t[key] || S.t.payError : '';
}
/** Bot-check failure, with the exact reason at the end so it can be diagnosed from a screenshot. */
function showBotError(code) {
  if (code === 'blocked' || code === 'not-loaded') { showError('botBlocked'); $('err').textContent += ` (${code})`; return; }
  showError('botFail');
  if (code) $('err').textContent += ` (${code})`;
}
function setBusy(b) { S.busy = b; $('addBtn').disabled = b; renderTiers(); }

// Paddle's script (~100 KB) is loaded only when someone may pay: a paid tier chosen, or the add button
// pressed on one. Free visitors never download it.
let paddleLoading = null;
function loadPaddle() {
  if (window.Paddle) return Promise.resolve();
  return (paddleLoading ??= new Promise((ok, fail) => {
    const sc = document.createElement('script');
    sc.src = 'https://cdn.paddle.com/paddle/v2/paddle.js';
    sc.onload = ok;
    sc.onerror = () => { paddleLoading = null; fail(new Error('paddle')); };
    document.head.appendChild(sc);
  }));
}
function initPaddle() {
  if (S.paddleReady || !S.cfg?.paddleToken || !window.Paddle) return;
  window.Paddle.Environment.set(S.cfg.paddleEnv === 'production' ? 'production' : 'sandbox');
  window.Paddle.Initialize({
    token: S.cfg.paddleToken,
    eventCallback: (ev) => {
      if (ev.name === 'checkout.completed') {
        // Paid: kept until the word lands, so a reload or a closed tab can pick the order up again.
        store.set('pendingOrder', JSON.stringify({ id: S.orderId, at: Date.now() }));
        window.Paddle.Checkout.close(); waitForWord();
      }
      if (ev.name === 'checkout.closed' && S.busy && !S.waiting) setBusy(false);
    },
  });
  S.paddleReady = true;
}

// Same rule as the server: letters of any script, digits, _ and . — up to 24, no spaces or links.
function cleanHandle(raw) {
  const h = raw.trim().replace(/^@+/, '');
  if (!h) return null;
  return /^[\p{L}\p{N}_](?:[\p{L}\p{N}_]|\.(?!\.)){0,22}[\p{L}\p{N}_]?$/u.test(h) && !h.endsWith('.') ? h : false;
}
async function addWord() {
  showError(null);
  const { word, problem } = checkDraft();
  if (!word) return $('word').focus();
  if (problem) { $('word').focus(); return showError(problem); }
  const handle = cleanHandle($('handle').value);
  if (handle === false) { $('handle').focus(); return showError('badHandle'); }
  if (S.invite) return addGiftWord(word, handle);
  if (S.tier === 0) return addFreeWord(word, handle);
  try { await loadPaddle(); } catch {}
  initPaddle();
  if (!S.paddleReady) return showError('notReady');
  if (S.busy) return;                         // a checkout is already opening or open
  setBusy(true);
  try {
    const res = await fetch('/api/orders', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ word, tier: S.tier, lang: S.lang, handle, ref: currentRef(), checkoutKey: checkoutKey(word, S.tier) }),
    });
    const data = await res.json();
    if (!res.ok) {
      setBusy(false);
      if (data.error === 'bad_handle') { $('handle').focus(); return showError('badHandle'); }
      if (data.error === 'word_not_allowed') { $('word').focus(); return showError('badWord'); }
      return showError(data.error === 'payments_not_configured' ? 'notReady' : 'payError');
    }
    store.set('handle', handle || '');
    S.orderId = data.orderId;
    window.Paddle.Checkout.open({
      items: [{ priceId: data.priceId, quantity: 1 }],
      customData: { order_id: data.orderId },
      settings: { displayMode: 'overlay', theme: ['paper', 'desert', 'rose'].includes(theme()) ? 'light' : 'dark', locale: PADDLE_LOCALES.has(S.lang) ? S.lang : S.lang === 'zh' ? 'zh-Hans' : 'en' },
    });
  } catch { setBusy(false); showError('payError'); }
}
$('addBtn').onclick = () => { unlockAudio(); addWord(); };

/** After payment, Paddle tells our server by webhook. We wait for the word to exist (usually 1–5 s). */
/** Your word is in the sentence (free or paid): show it, celebrate, invite sharing. */
async function wordLanded(d) {
  if (d.country) S.country = d.country;      // the server's answer is the truth
  S.mine = { number: d.number, word: d.word, tier: d.tier ?? S.tier, country: S.country, handle: store.get('handle') || null };
  store.set('mine', JSON.stringify(S.mine));
  if (d.total !== undefined) S.total = d.total;
  S.draft = ''; $('word').value = '';
  S.waiting = false; setBusy(false); showError(null);
  await poll();
  renderWords(d.number);
  renderShare();
  celebrate();
  if (MS.has(d.number)) {                     // a milestone word: a second wave and its own message
    setTimeout(celebrate, 900);
    const el = $('toast'); el.hidden = false;
    el.textContent = S.t.msYou.replace('{n}', fmt(d.number));
    el.classList.remove('toast'); void el.offsetWidth; el.classList.add('toast');
  }
  loadStats();
  $('share').scrollIntoView({ behavior: 'smooth', block: 'center' });
}

// ───────── free word: bot check + submit ─────────
// Turnstile (Cloudflare's CAPTCHA replacement) usually passes invisibly; it only asks for a
// click when it is unsure. Loaded only when the free tier is chosen and a site key is set.
let ts = { loading: null, id: null, token: null, waiters: [], err: null };
const tsDone = (tok) => ts.waiters.splice(0).forEach((w) => w(tok));
function loadTurnstile() {
  const key = S.cfg?.turnstileSiteKey;
  if (!key || ts.loading) return;
  ts.loading = new Promise((ok, fail) => {
    if (window.turnstile) return ok();
    window.onTurnstileLoad = ok;
    const sc = document.createElement('script');
    sc.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?onload=onTurnstileLoad&render=explicit';
    sc.async = true; sc.defer = true;
    sc.onerror = () => { sc.remove(); fail(new Error('blocked')); };   // a content blocker or the network stopped it
    document.head.appendChild(sc);
  }).then(() => {
    const opts = {
      sitekey: key, action: 'add_word', appearance: 'interaction-only', theme: ['paper', 'desert', 'rose'].includes(theme()) ? 'light' : 'dark',
      callback: (tok) => { ts.token = tok; ts.err = null; tsDone(tok); },
      'expired-callback': () => (ts.token = null),
      'error-callback': (code) => { ts.token = null; ts.err = String(code || 'error'); tsDone(null); },
    };
    try { ts.id = window.turnstile.render('#tsBox', { ...opts, language: S.lang }); }
    catch { ts.id = window.turnstile.render('#tsBox', { ...opts, language: 'auto' }); }   // a language Turnstile doesn't have
  }).catch(() => {
    ts.loading = null;            // let the next try load it again
    ts.err = 'blocked';
    tsDone(null);
  });
}
function turnstileToken() {
  if (!S.cfg?.turnstileSiteKey) return Promise.resolve(null);
  if (ts.token) return Promise.resolve(ts.token);
  ts.err = null;
  if (ts.id != null && window.turnstile) { try { window.turnstile.reset(ts.id); } catch {} }   // ask again after a failure
  loadTurnstile();
  return new Promise((ok) => { ts.waiters.push(ok); setTimeout(() => ok(null), 20000); });
}
async function addFreeWord(word, handle) {
  setBusy(true);
  const token = await turnstileToken();
  if (S.cfg?.turnstileSiteKey && !token) { setBusy(false); return showBotError(ts.err || (window.turnstile ? 'no-token' : 'not-loaded')); }
  try {
    const res = await fetch('/api/free', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ word, handle, lang: S.lang, turnstile: token, ref: currentRef() }),
    });
    const data = await res.json();
    if (token && window.turnstile) { ts.token = null; window.turnstile.reset(ts.id); } // tokens are single-use
    if (!res.ok) {
      setBusy(false);
      if (data.error === 'bot_check') return showBotError('srv:' + (data.codes || []).join(','));
      const map = { free_used: 'alreadyUsed', too_many_free: 'tooMany', word_not_allowed: 'badWord', bad_handle: 'badHandle' };
      if (data.error === 'free_used') { S.freeUsed = true; S.tier = 5; renderTiers(); }
      return showError(map[data.error] || 'payError');
    }
    store.set('handle', handle || '');
    S.freeUsed = true; S.tier = 5;
    wordLanded(data);
  } catch { setBusy(false); showError('payError'); }
}

// ───────── the smiling globe at the top ─────────
// Loaded after the sentence (it is decoration, not the first thing to read). A greeting pressed on the
// globe goes into the add-word box, where it can still be changed before sending.
function pickGreeting(word) {
  $('word').value = word;
  S.draft = word;
  renderPreview();
  sparkle?.();
  $('addCard').scrollIntoView({ behavior: REDUCED ? 'auto' : 'smooth', block: 'center' });
  setTimeout(() => { $('word').focus({ preventScroll: true }); $('word').select(); }, REDUCED ? 0 : 450);
}
function mountGlobe() {
  const host = $('planet');
  if (!host || host.dataset.on) return;
  host.dataset.on = '1';
  import('./planet.js')
    .then((m) => m.mountPlanet(host, { onSelect: pickGreeting, label: `${S.t.h1a} ${S.t.h1b}` }))
    .catch((e) => { console.warn('globe not loaded', e); host.remove(); });
}

// One key per draft (word + tier): a double click, a second try or a reload reuses the same order.
function checkoutKey(word, tier) {
  const draft = `${tier}:${word}`;
  let saved = null;
  try { saved = JSON.parse(store.get('checkoutKey') || 'null'); } catch {}
  if (saved?.draft === draft) return saved.key;
  const key = 'k_' + Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, '0')).join('');
  store.set('checkoutKey', JSON.stringify({ draft, key }));
  return key;
}
function forgetPendingOrder() { store.set('pendingOrder', ''); store.set('checkoutKey', ''); }

/** After payment, Paddle tells our server by webhook. We wait for the word to exist (usually 1–5 s). */
async function waitForWord(tries = 30) {
  if (!S.orderId) return;
  S.waiting = true;
  showStatus(S.t.confirming);
  for (let i = 0; i < tries; i++) {
    const res = await fetch(`/api/orders/${S.orderId}`).catch(() => null);
    const d = res ? await res.json().catch(() => null) : null;
    if (res?.status === 200 && d) {
      forgetPendingOrder();
      S.waiting = false; setBusy(false);
      if (d.state === 'refunded') return showStatus(S.t.orderRefunded);
      if (d.state === 'disputed') return showStatus(S.t.orderDisputed);
      return wordLanded(d);
    }
    if (d?.state === 'failed') { forgetPendingOrder(); S.waiting = false; setBusy(false); return showStatus(S.t.orderFailed); }
    if (d?.state === 'stuck') break;
    await new Promise((r) => setTimeout(r, 2000));
  }
  S.waiting = false; setBusy(false);
  showStatus(S.t.stillPending, true);
}
/** A status line under the add button; with `check`, a button to ask the server again. */
function showStatus(text, check = false) {
  const el = $('err');
  el.hidden = false;
  el.textContent = text + ' ';
  if (check) {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'linkbtn'; b.textContent = S.t.checkStatus;
    b.onclick = () => waitForWord(5);
    el.append(b);
  }
}
/** A payment started before a reload or on another visit: finish it here. */
async function resumeOrder() {
  let p = null;
  try { p = JSON.parse(store.get('pendingOrder') || 'null'); } catch {}
  if (!p?.id || !/^[0-9a-f]{32}$/.test(p.id) || Date.now() - p.at > 3 * 86400_000) return;
  const res = await fetch(`/api/orders/${p.id}`).catch(() => null);
  const d = res ? await res.json().catch(() => null) : null;
  if (!d) return;
  S.orderId = p.id;
  if (res.status === 200) {
    if (S.mine?.number === d.number) return forgetPendingOrder();
    return waitForWord(1);
  }
  if (d.state === 'failed') return forgetPendingOrder();   // never paid: nothing to show
  showStatus(d.state === 'stuck' ? S.t.orderStuck : S.t.resumeNote, true);
}

function celebrate() {
  const colors = ['#F2C14E', '#E0533D', '#9ED9B8', '#8FB8F2', '#F4A7A0'];
  $('confetti').innerHTML = Array.from({ length: 24 }, (_, i) => `<span class="conf" style="left:${(i * 41) % 100}%;background:${colors[i % 5]};animation-delay:${(i % 6) * 0.07}s"></span>`).join('');
  $('confetti').insertAdjacentHTML('beforeend', '<img class="burst i3d" src="/icons/party.webp" width="160" height="160" alt="">');
  setTimeout(() => ($('confetti').innerHTML = ''), 1800);
  fanfare();
}

// ───────── decoration ─────────
function decorate() {
  const fw = ['hello', 'مرحبا', 'hola', '你好', 'coffee', 'GOAL', 'forever', 'yalla', 'moon', 'bonjour'];
  $('floaters').innerHTML = fw.map((w, i) => `<span class="float" style="left:${(i * 37) % 92}%;top:${(i * 53) % 80}%;font-size:${22 + (i % 4) * 12}px;animation-delay:${-i * 0.7}s">${w}</span>`).join('');
  const f = REGIONS.filter((_, i) => i % 3 === 0).map(flag).join('</span><span>');
  $('flags').innerHTML = `<span>${f}</span><span>${f}</span>`;
}

// ───────── online now ─────────
// One WebSocket to the server's Presence object, which pushes the number of open pages.
// Closed a minute after the tab is hidden (so the count means "people here now") and
// reopened when the visitor comes back. Reconnects with back-off if the network drops.
const online = { ws: null, retry: 1000, hideTimer: 0 };
function connectOnline() {
  if (online.ws || document.hidden || !('WebSocket' in window)) return;
  const ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/api/online`);
  online.ws = ws;
  ws.onmessage = (e) => {
    try {
      const msg = JSON.parse(e.data);
      // Live push: the sentence has a new version. Fetch it soon; the random wait spreads a crowd of pages.
      if (typeof msg.v === 'number' && (S.version === undefined || msg.v > S.version)) {
        S.want = msg.v;
        pollDelay = POLL_FAST;
        schedulePoll(0, 500);
      }
      const n = msg.online;
      if (typeof n !== 'number') return;
      $('onlineBar').hidden = false;
      countTo($('onlineNo'), n);
      online.retry = 1000;
    } catch {}
  };
  ws.onclose = () => {
    online.ws = null;
    if (document.hidden) return;
    setTimeout(connectOnline, online.retry);
    online.retry = Math.min(online.retry * 2, 60000);
  };
}
document.addEventListener('visibilitychange', () => {
  clearTimeout(online.hideTimer);
  if (document.hidden) online.hideTimer = setTimeout(() => online.ws?.close(), 60000);
  else connectOnline();
});

// ───────── themes ─────────
// Six themes (colours in /themes.css). The inline script in <head> applied the saved choice, or
// Night/Paper by the device setting, before the first paint. Saved only when the visitor picks.
const THEMES = [
  // id, page colour (browser bar), swatch ring, swatch dot
  ['night', '#16140F', '#F1EADB', '#F2C14E'], ['paper', '#F6F0E3', '#1D1A15', '#F2C14E'],
  ['ocean', '#0D1B2A', '#EAF2FF', '#6FE3C1'], ['desert', '#F3E4C9', '#2A1A10', '#E9A53F'],
  ['rose', '#FBEEF1', '#2B1620', '#F49AB5'], ['forest', '#0E1A13', '#EAF4EC', '#8EE3B0'],
];
const theme = () => document.documentElement.dataset.theme || 'night';
function applyTheme(t, animate) {
  const html = document.documentElement;
  if (animate && !REDUCED) { html.classList.add('theming'); setTimeout(() => html.classList.remove('theming'), 400); }
  html.dataset.theme = t;
  $('themeColor').setAttribute('content', (THEMES.find((x) => x[0] === t) || THEMES[0])[1]);
  renderThemeBtn();
}
function renderThemeBtn() {
  const names = S.t.themeNames;
  if (!names) return;
  $('themeBtn').setAttribute('aria-label', names[0]);
  $('themeBtn').title = names[0];
  $('themeMenu').setAttribute('aria-label', names[0]);
  $('themeMenu').innerHTML = THEMES.map(([id, bg, ring, dot], i) =>
    `<button type="button" class="swatch" data-theme-id="${id}" aria-pressed="${id === theme()}"><i style="background:${bg};border-color:${ring};--sw-acc:${dot}" aria-hidden="true"></i>${esc(names[i + 1])}</button>`).join('');
}
function toggleThemeMenu(open) {
  const m = $('themeMenu');
  open = open ?? m.hidden;
  m.hidden = !open;
  $('themeBtn').setAttribute('aria-expanded', String(open));
  if (open) m.querySelector('[aria-pressed=true]')?.focus();
}
$('themeBtn').onclick = (e) => { e.stopPropagation(); toggleThemeMenu(); };
$('themeMenu').onclick = (e) => {
  const b = e.target.closest('[data-theme-id]');
  if (!b) return;
  const t = b.dataset.themeId;
  store.set('theme', t); applyTheme(t, true); sparkle();
  toggleThemeMenu(false); $('themeBtn').focus();
};
document.addEventListener('click', (e) => { if (!$('themeMenu').hidden && !e.target.closest('.themepick')) toggleThemeMenu(false); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('themeMenu').hidden) { toggleThemeMenu(false); $('themeBtn').focus(); } });
matchMedia('(prefers-color-scheme: light)').addEventListener('change', (e) => { if (!store.get('theme')) applyTheme(e.matches ? 'paper' : 'night', true); });

// ───────── motion ─────────
const REDUCED = matchMedia('(prefers-reduced-motion: reduce)').matches;
document.documentElement.classList.add('js');
function setupMotion() {
  // Sections slide in as they scroll into view.
  const items = document.querySelectorAll('.reveal');
  if (!('IntersectionObserver' in window) || REDUCED) items.forEach((el) => el.classList.add('in'));
  else {
    const io = new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target); } }), { threshold: 0.12 });
    items.forEach((el) => io.observe(el));
  }
  if (REDUCED || !matchMedia('(pointer: fine)').matches) return;
  // Desktop: cards tilt towards the mouse in 3D.
  document.querySelectorAll('.tilt, .card, .share').forEach((el) => {
    el.classList.add('tilt');
    el.addEventListener('pointermove', (e) => {
      const r = el.getBoundingClientRect(), x = (e.clientX - r.left) / r.width - 0.5, y = (e.clientY - r.top) / r.height - 0.5;
      const max = r.width > 500 ? 3 : 8;
      el.style.transform = `perspective(900px) rotateX(${(-y * max).toFixed(2)}deg) rotateY(${(x * max).toFixed(2)}deg)`;
    });
    el.addEventListener('pointerleave', () => (el.style.transform = ''));
  });
}

// ───────── start ─────────
(async function start() {
  applyTheme(theme());
  connectOnline();
  setupMotion();
  S.country = 'XX';                          // until /api/config says where the visitor is
  $('handle').value = store.get('handle') ? '@' + store.get('handle') : '';
  try { const m = JSON.parse(store.get('mine') || 'null'); if (m?.number && m.word) S.mine = m; } catch {}   // your word, kept for the share image
  decorate();
  renderLangSelect();
  setLang(pickLang());
  $('lang').value = S.lang;
  try {
    S.cfg = await fetch('/api/config').then((x) => x.json());
    S.freeUsed = !!S.cfg.freeUsed;
    if (S.cfg.contactEmail) { $('contact').href = 'mailto:' + S.cfg.contactEmail; $('contact').hidden = false; }
    if (S.cfg.country) S.country = S.cfg.country;
    renderCountries();
  } catch {}
  await readPartnerLinks();
  renderTiers();
  if (S.giftBad) showError('giftBad');
  await Promise.allSettled([loadSentence(), loadStats(), checkMine()]);
  resumeOrder();
  mountGlobe();
  renderShare();
  schedulePoll();
  setInterval(() => { if (!document.hidden) loadStats(); }, 30000);
  if (new URLSearchParams(location.search).get('gold')) setTimeout(takeSeat, 400);   // from an open seat on /sentence
  window.addEventListener('load', initPaddle);
})();

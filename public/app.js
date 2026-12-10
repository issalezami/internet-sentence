// The Internet Sentence — live site. Talks to the Worker API (/api/*) and Paddle checkout.
import { KEYS, TR, EXTRA, RTL, NAME_LABEL, BAD_HANDLE, FREE_KEYS, FREE_T, THEME_NAMES, ONLINE_LABEL, ANON_LABEL, HOVER_GOLD, MORE_KEYS, MORE_T } from './i18n.js';
import { ensureFlags } from './flags.js';
ensureFlags();
import { LEGAL_NAV } from './legal-nav.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const fmt = (n) => Number(n || 0).toLocaleString('en-US');
const store = { get: (k) => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch {} } };

const REGIONS = 'AD AE AF AG AI AL AM AO AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BW BY BZ CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GT GU GW GY HK HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG US UY UZ VA VC VE VG VI VN VU WF WS XK YE YT ZA ZM ZW'.split(' ');
const flag = (c) => (c && c.length === 2 ? String.fromCodePoint(...c.toUpperCase().split('').map((ch) => 127397 + ch.charCodeAt(0))) : '');
const PADDLE_LOCALES = new Set(['ar', 'da', 'de', 'en', 'es', 'fr', 'it', 'ja', 'ko', 'nl', 'no', 'pl', 'pt', 'ru', 'sv', 'tr', 'zh-Hans', 'cs', 'hu', 'uk', 'id', 'th', 'vi']);

const S = {
  lang: 'en', t: {}, tier: 0, freeUsed: false, country: 'OM', draft: '', words: [], total: 0, stats: null, cfg: null,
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
  // Keep "#1,003" in one piece inside right-to-left sentences (otherwise it shows as "1,003#").
  for (const k of ['goalNext', 'msYou', 'imgLine']) t[k] = t[k].replace(/#\{([nm])\}/g, '\u2066#{$1}\u2069');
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
  $('searchTitle').textContent = t.searchTitle;
  $('q').placeholder = t.searchPh;
  $('hallTitle').textContent = t.msWord;
  $('simgShare').textContent = t.shareImg;
  $('simgSave').textContent = t.saveImg;
  countryIdx = null;
  renderGoal();
  renderHalls();
  if ($('q').value) runSearch();
}
function renderLegalLinks() {
  const labels = LEGAL_NAV[S.lang] || LEGAL_NAV.en;
  for (const page of ['terms', 'privacy', 'refund']) {
    const a = $('lnk-' + page);
    a.href = S.lang === 'en' || !LEGAL_NAV[S.lang] ? '/' + page : `/${S.lang}/${page}`;
    a.textContent = labels[page];
  }
}

const names = () => { try { return new Intl.DisplayNames([S.lang], { type: 'region' }); } catch { return null; } };
const cname = (code, dn = names()) => { try { return dn ? dn.of(code) : code; } catch { return code; } };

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
function renderCountries() {
  const dn = names();
  const opts = REGIONS.map((c) => ({ c, n: cname(c, dn) })).sort((a, b) => a.n.localeCompare(b.n, S.lang));
  $('country').innerHTML = opts.map((o) => `<option value="${o.c}">${flag(o.c)}  ${esc(o.n)}</option>`).join('');
  $('country').value = S.country;
}

// ───────── sentence ─────────
function wordHtml(w, isNew) {
  const cls = ['w', w.tier === 10 ? 't10' : w.tier === 5 ? 't5' : '', MS.has(w.number) ? 'ms' : '', isNew ? 'new' : '', S.mine && S.mine.number === w.number ? 'mine' : ''].join(' ');
  // Gold words can be reached with the keyboard too; the card shows on focus as well as on hover.
  const focus = w.tier === 10 || MS.has(w.number) ? ' tabindex="0"' : '';
  return `<span class="${cls}" data-n="${w.number}"${focus}><span class="fl" aria-hidden="true">${flag(w.country)}</span>${esc(w.word)}</span> `;
}
function renderWords(newFrom = Infinity) {
  $('words').innerHTML = S.words.map((w) => wordHtml(w, w.number >= newFrom)).join('');
  tip.refresh();
  renderGoal();
  $('nextNo').textContent = '#' + fmt(S.total + 1);
  $('pTotal').textContent = fmt(S.total);
  renderEarlier();
  renderShare();
}
// ───────── the goal: one million words ─────────
const GOAL = 1_000_000;
const MILESTONES = [1, 1000, 10000, 100000, 1000000];
const MS = new Set(MILESTONES);
const MS_LABEL = ['#1', '1K', '10K', '100K', '1M'];
// The bar is logarithmic so every milestone is visible from day one; the percentage beside it is the real one.
const logPos = (n) => Math.min(100, (Math.log10(Math.max(0, n) + 1) / 6) * 100);
const latestNo = () => S.words.at(-1)?.number ?? S.total;
function pctText(total) {
  const p = (total / GOAL) * 100;
  if (p >= 1) return p.toFixed(p >= 10 ? 0 : 1) + '%';
  return new Intl.NumberFormat('en-US', { maximumSignificantDigits: 2 }).format(p) + '%';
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
}
function renderHalls() {
  if (!S.t.msWord) return;
  const got = new Map((S.stats?.milestones || []).map((w) => [w.number, w]));
  const next = MILESTONES.find((m) => m > latestNo());
  const dn = names();
  $('halls').innerHTML = MILESTONES.map((m) => {
    const w = got.get(m);
    const label = `#${fmt(m)}${m === 1 ? ' · ' + esc(S.t.msFirst) : ''}`;
    if (w) return `<div class="hall got"><span class="no">${label}</span><span class="wd">${esc(w.word)}</span><span class="by">${flag(w.country)} ${w.handle ? '<bdi>@' + esc(w.handle) + '</bdi> · ' : ''}${esc(cname(w.country, dn))}</span></div>`;
    if (m === next) return `<div class="hall next"><span class="no">${label}</span><span class="wd">${esc(S.t.msOpen)}</span></div>`;
    return `<div class="hall later"><span class="no">${label}</span><span class="wd">…</span></div>`;
  }).join('');
}

// ───────── search inside the sentence ─────────
// Words and names by prefix, one word by #number, or every word from a country typed by name
// (in the page's language or in English).
let countryIdx = null, sTimer = 0, sSeq = 0;
const fold = (x) => x.toLocaleLowerCase().normalize('NFD').replace(/\p{M}/gu, '').trim();
function matchCountry(q) {
  const n = fold(q);
  if (n.length < 3) return null;
  if (!countryIdx) {
    const local = names(), en = (() => { try { return new Intl.DisplayNames(['en'], { type: 'region' }); } catch { return null; } })();
    countryIdx = REGIONS.map((c) => [c, [cname(c, local), cname(c, en)].filter(Boolean).map(fold)]);
  }
  const exact = countryIdx.find(([, ns]) => ns.includes(n));
  if (exact) return exact[0];
  const starts = countryIdx.filter(([, ns]) => ns.some((x) => x.startsWith(n)));
  return starts.length === 1 ? starts[0][0] : null;
}
function ctxWord(w, cls = 'dim') { return `<span class="${cls}">${esc(w.word)}<span class="fl">${flag(w.country)}</span></span>`; }
async function runSearch() {
  const q = $('q').value.trim(), box = $('sres');
  if (!q) { box.innerHTML = ''; return; }
  const isNum = /^#?[\d٠-٩۰-۹,\s]+$/.test(q);
  const cc = isNum || q.startsWith('@') ? null : matchCountry(q);
  if (!cc && !isNum && q.replace(/^@/, '').length < 2) return;
  const seq = ++sSeq;
  const r = await fetch(`/api/search?q=${encodeURIComponent(q)}${cc ? '&cc=' + cc : ''}`).then((x) => x.json()).catch(() => null);
  if (seq !== sSeq) return;                       // a newer search has started
  const list = r?.results || [];
  if (!list.length) { box.innerHTML = `<p class="snone">${esc(S.t.searchNone)}</p>`; return; }
  const dn = names();
  box.innerHTML = (cc ? `<p class="snone">${flag(cc)} ${esc(cname(cc, dn))}</p>` : '') + list.map((w) => {
    const cls = w.tier === 10 ? 't10' : w.tier === 5 ? 't5' : '';
    const before = w.before.map((x) => ctxWord(x)).join(' '), after = w.after.map((x) => ctxWord(x)).join(' ');
    return `<div class="r" dir="ltr"><div class="ctx">${w.before.length ? '<span class="dim">…</span> ' : ''}${before} <b class="${cls}">${esc(w.word)}</b><span class="fl">${flag(w.country)}</span> ${after}${w.after.length ? ' <span class="dim">…</span>' : ''}</div>`
      + `<div class="meta">#${fmt(w.number)} · ${flag(w.country)} ${w.handle ? '<bdi>@' + esc(w.handle) + '</bdi> · ' : ''}${esc(cname(w.country, dn))}${MS.has(w.number) ? ' · ' + esc(w.number === 1 ? S.t.msFirst : S.t.msWord) : ''}</div></div>`;
  }).join('');
}
$('q').addEventListener('input', () => { clearTimeout(sTimer); sTimer = setTimeout(runSearch, 280); });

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
  $('earlier').textContent = before ? S.t.earlier.replace('{n}', fmt(before)) : '';
}
function renderPreview() {
  const clean = S.draft.replace(/\s+/g, '').slice(0, 20);
  const p = $('preview');
  p.textContent = clean;
  p.className = 'preview ' + (S.tier === 10 ? 't10' : S.tier === 5 ? 't5' : '');
}

// ───────── tiers & button ─────────
const TIER_ICON = { 0: 'dove', 5: 'gem', 10: 'crown' };
const TIER_LIST = [0, 5, 10];
function renderTiers() {
  const t = S.t;
  if (S.freeUsed && S.tier === 0) S.tier = 5;
  $('tiers').innerHTML = TIER_LIST.map((p, i) => {
    const off = p === 0 && S.freeUsed;
    const price = p === 0 ? esc(t.free) : `<span dir="ltr">$${p}</span>`;
    return `<button type="button" class="tier ${p === 10 ? 'gold' : ''} ${p === 0 ? 'free' : ''}" data-tier="${p}" aria-pressed="${p === S.tier}" ${off ? 'disabled' : ''}><img class="ico i3d" src="/icons/${TIER_ICON[p]}.webp" width="160" height="160" alt=""><strong>${price}</strong><span>${esc(p === 0 ? t.tiers[0] : t.tiers[i])}</span></button>`;
  }).join('');
  $('tierNote').textContent = S.tier === 0 ? t.freeNote : S.freeUsed && S.tier === 5 ? t.freeUsed : t.notes[TIER_LIST.indexOf(S.tier)];
  const label = S.tier === 0 ? esc(t.freeAdd) : `${esc(t.add)} \u2066$${S.tier}\u2069`;
  $('addBtn').innerHTML = S.busy ? '…' : `<img class="ico i3d" src="/icons/sparkles.webp" width="160" height="160" alt=""><span>${label}</span>`;
  $('tsBox').hidden = S.tier !== 0 || !S.cfg?.turnstileSiteKey;
  if (S.tier === 0) loadTurnstile();
  renderPreview();
}
$('tiers').addEventListener('click', (e) => {
  const b = e.target.closest('[data-tier]');
  if (!b || b.disabled) return;
  S.tier = Number(b.dataset.tier);
  renderTiers();
});
$('word').addEventListener('input', (e) => { S.draft = e.target.value; renderPreview(); });
$('country').addEventListener('change', (e) => { S.country = e.target.value; store.set('country', S.country); });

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
  renderHalls();
  countTo($('sWords'), s.total_words);
  countTo($('sCountries'), s.countries);
  countTo($('sRaised'), s.raised_usd, '$');
  countTo($('sGold'), s.gold_words);
  $('goldBox').hidden = !s.goldToday?.length;
  $('gold').innerHTML = (s.goldToday || []).map((g) => `<div class="row"><span class="goldw">${esc(g.word)}</span><span class="mono" dir="ltr" style="font-size:14px;color:var(--muted)">${flag(g.country)} ${g.handle ? '<bdi>@' + esc(g.handle) + '</bdi>' : ''}</span></div>`).join('');
  const top = s.topCountries || [];
  $('topBox').hidden = !top.length;
  $('topTitle').textContent = S.t.topCountries.replace(/·.*$/, '').trim();
  const max = top[0]?.words || 1;
  const colors = ['#F2C14E', '#E0533D', '#9ED9B8', '#8FB8F2', '#F4A7A0', '#F1EADB'];
  const dn = names();
  $('top').innerHTML = top.map((k, i) => `<div style="display:flex;flex-direction:column;gap:4px"><div class="row" style="font-size:16px"><span><span style="font-size:20px">${flag(k.country)}</span> ${esc(cname(k.country, dn))}</span><strong dir="ltr">${fmt(k.words)}</strong></div><div class="meter"><div style="width:${Math.round((k.words / max) * 100)}%;background:${colors[i % 6]}"></div></div></div>`).join('');
}

// ───────── share ─────────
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
    try { await navigator.clipboard.writeText(link); } catch {}
    $('copy').textContent = t.copied;
    setTimeout(() => ($('copy').textContent = S.t.copy), 1800);
  };
}

// ───────── music & sound ─────────
// Everything is synthesised with Web Audio, so there is nothing to download. Browsers only allow
// sound after a tap, so the context is created ("unlocked") on the first tap: the music button,
// or the add-word button (so the fanfare can play when the word lands after payment).
const audio = { ctx: null, master: null, timer: 0, on: false, step: 0, next: 0, silent: null };
const BPM = 112, EIGHTH = 60 / BPM / 2;
// I–V–vi–IV in C: the "everyone sing along" progression.
const CHORDS = [[261.6, 329.6, 392.0], [196.0, 246.9, 293.7], [220.0, 261.6, 329.6], [174.6, 220.0, 261.6]];
const MELODY = [0, 1, 2, 1, 2, 1, 0, 2];

function unlockAudio() {
  try {
    if (!audio.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      audio.ctx = new AC();
      audio.master = audio.ctx.createGain();
      audio.master.gain.value = 0.55;
      audio.master.connect(audio.ctx.destination);
    }
    // iPhone: Web Audio is muted by the silent switch unless the page plays as "media".
    if (navigator.audioSession) navigator.audioSession.type = 'playback';
    else if (!audio.silent) {
      audio.silent = new Audio('data:audio/wav;base64,UklGRkQDAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YSADAACAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgA==');
      audio.silent.loop = true; audio.silent.play().catch(() => {});
    }
    if (audio.ctx.state === 'suspended') audio.ctx.resume();
  } catch {}
}
function tone(f, at, len, type, vol) {
  const c = audio.ctx, o = c.createOscillator(), g = c.createGain();
  o.type = type; o.frequency.value = f;
  g.gain.setValueAtTime(0.0001, at);
  g.gain.exponentialRampToValueAtTime(vol, at + 0.015);
  g.gain.exponentialRampToValueAtTime(0.0001, at + len);
  o.connect(g); g.connect(audio.master); o.start(at); o.stop(at + len + 0.05);
}
function kick(at) {
  const c = audio.ctx, o = c.createOscillator(), g = c.createGain();
  o.frequency.setValueAtTime(140, at); o.frequency.exponentialRampToValueAtTime(45, at + 0.18);
  g.gain.setValueAtTime(0.22, at); g.gain.exponentialRampToValueAtTime(0.0001, at + 0.22);
  o.connect(g); g.connect(audio.master); o.start(at); o.stop(at + 0.25);
}
let noiseBuf = null;
function hat(at, vol) {
  const c = audio.ctx;
  if (!noiseBuf) { noiseBuf = c.createBuffer(1, c.sampleRate * 0.05, c.sampleRate); const d = noiseBuf.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1; }
  const src = c.createBufferSource(), hp = c.createBiquadFilter(), g = c.createGain();
  src.buffer = noiseBuf; hp.type = 'highpass'; hp.frequency.value = 7000;
  g.gain.setValueAtTime(vol, at); g.gain.exponentialRampToValueAtTime(0.0001, at + 0.04);
  src.connect(hp); hp.connect(g); g.connect(audio.master); src.start(at);
}
function playStep(s, at) {
  const bar = Math.floor(s / 8), i = s % 8, ch = CHORDS[bar % 4];
  tone(ch[MELODY[i]] * 2, at, 0.32, 'triangle', 0.06);           // bright arpeggio
  if (i === 0) { ch.forEach((f) => tone(f, at, EIGHTH * 7.5, 'sine', 0.035)); tone(ch[0] / 2, at, EIGHTH * 7, 'sine', 0.11); } // pad + bass
  if (i === 4) tone(ch[0] / 2, at, EIGHTH * 3, 'sine', 0.08);
  if (bar >= 2 && (i === 0 || i === 4)) kick(at);                  // the beat comes in after two bars
  if (bar >= 2 && i % 2 === 1) hat(at, 0.05);
}
// Look-ahead scheduler: timers are only used to queue notes ~0.2 s ahead on the audio clock,
// so the rhythm stays steady even when the page is busy.
function schedule() {
  while (audio.next < audio.ctx.currentTime + 0.2) { playStep(audio.step++, audio.next); audio.next += EIGHTH; }
}
function startMusic() {
  unlockAudio();
  if (!audio.ctx) return;
  audio.step = 0; audio.next = audio.ctx.currentTime + 0.08;
  clearInterval(audio.timer); audio.timer = setInterval(schedule, 50);
  audio.on = true; store.set('music', 'on');
}
function stopMusic() { clearInterval(audio.timer); audio.on = false; store.set('music', 'off'); }
document.addEventListener('visibilitychange', () => {   // no music from a background tab
  if (!audio.ctx) return;
  if (document.hidden) audio.ctx.suspend(); else { audio.ctx.resume(); if (audio.on) audio.next = audio.ctx.currentTime + 0.08; }
});
function blip(tier) {
  if (!audio.ctx || audio.ctx.state !== 'running') return;
  const t = audio.ctx.currentTime + 0.02;
  (tier === 10 ? [784, 988, 1175, 1568] : tier === 5 ? [659, 880, 1047] : [880]).forEach((f, i) => tone(f, t + i * 0.08, 0.3, 'sine', 0.1));
}
/** Your word is in: a short rising fanfare that ends on a big chord — the "now share it" moment. */
function fanfare() {
  unlockAudio();
  if (!audio.ctx) return;
  const t = audio.ctx.currentTime + 0.05;
  [523.3, 659.3, 784, 1046.5].forEach((f, i) => tone(f, t + i * 0.11, 0.35, 'triangle', 0.12));
  [523.3, 659.3, 784, 1046.5, 1318.5].forEach((f) => tone(f, t + 0.48, 1.6, 'sine', 0.07));
  kick(t + 0.48);
}
/** A small sparkle when someone taps a share button. */
function sparkle() {
  if (!audio.ctx || audio.ctx.state !== 'running') return;
  const t = audio.ctx.currentTime + 0.01;
  [1568, 2093, 2637].forEach((f, i) => tone(f, t + i * 0.05, 0.18, 'sine', 0.06));
}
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
async function loadSentence() {
  const r = await fetch('/api/sentence?limit=40').then((x) => x.json());
  S.words = r.words || [];
  S.total = r.total || S.words.length;
  renderWords();
}
// Live updates. Polling is the only steady load on the server, so it backs off when the
// sentence is quiet and stops entirely while the tab is hidden.
const POLL_FAST = 4000, POLL_SLOW = 15000;
let pollDelay = POLL_FAST, pollTimer = 0;
function schedulePoll(ms = pollDelay) {
  clearTimeout(pollTimer);
  if (document.hidden) return; // resumes on visibilitychange
  pollTimer = setTimeout(async () => { await poll(); schedulePoll(); }, ms + Math.random() * 600);
}
document.addEventListener('visibilitychange', () => {
  if (document.hidden) return clearTimeout(pollTimer);
  pollDelay = POLL_FAST;
  schedulePoll(0);
  loadStats();
});
async function poll() {
  const last = S.words.at(-1)?.number || 0;
  try {
    const r = await fetch(`/api/sentence?after=${last}&limit=20`).then((x) => x.json());
    // Quiet sentence → wait a little longer each time (4 s up to 15 s); new words → back to 4 s.
    pollDelay = r.words?.length ? POLL_FAST : Math.min(pollDelay + 1500, POLL_SLOW);
    if (r.words?.length) {
      S.words = S.words.concat(r.words).slice(-40);
      S.total += r.words.length;
      renderWords(r.words[0].number);
      const w = r.words.at(-1);
      if (!S.mine || w.number !== S.mine.number) toast(w);
      blip(w.tier);
    }
  } catch {}
}
async function loadStats() {
  try { S.stats = await fetch('/api/stats').then((x) => x.json()); renderStats(); } catch {}
}

// ───────── checkout (Paddle) ─────────
function showError(key) {
  const el = $('err');
  el.hidden = !key;
  el.textContent = key ? S.t[key] || S.t.payError : '';
}
function setBusy(b) { S.busy = b; $('addBtn').disabled = b; renderTiers(); }

function initPaddle() {
  if (S.paddleReady || !S.cfg?.paddleToken || !window.Paddle) return;
  window.Paddle.Environment.set(S.cfg.paddleEnv === 'production' ? 'production' : 'sandbox');
  window.Paddle.Initialize({
    token: S.cfg.paddleToken,
    eventCallback: (ev) => {
      if (ev.name === 'checkout.completed') { window.Paddle.Checkout.close(); waitForWord(); }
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
  const word = S.draft.replace(/\s+/g, '').slice(0, 20);
  if (!word) return $('word').focus();
  const handle = cleanHandle($('handle').value);
  if (handle === false) { $('handle').focus(); return showError('badHandle'); }
  if (S.tier === 0) return addFreeWord(word, handle);
  initPaddle();
  if (!S.paddleReady) return showError('notReady');
  setBusy(true);
  try {
    const res = await fetch('/api/orders', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ word, tier: S.tier, country: S.country, lang: S.lang, handle }),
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
  S.mine = { number: d.number, word: d.word, tier: d.tier ?? S.tier, country: S.country, handle: store.get('handle') || null };
  store.set('mine', JSON.stringify(S.mine));
  S.total = Math.max(S.total, d.total || 0);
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
let ts = { loading: null, id: null, token: null, waiters: [] };
function loadTurnstile() {
  const key = S.cfg?.turnstileSiteKey;
  if (!key || ts.loading) return;
  ts.loading = new Promise((ok) => {
    window.onTurnstileLoad = ok;
    const sc = document.createElement('script');
    sc.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?onload=onTurnstileLoad&render=explicit';
    sc.async = true; sc.defer = true;
    document.head.appendChild(sc);
  }).then(() => {
    ts.id = window.turnstile.render('#tsBox', {
      sitekey: key, appearance: 'interaction-only', theme: ['paper', 'desert', 'rose'].includes(theme()) ? 'light' : 'dark', language: S.lang,
      callback: (tok) => { ts.token = tok; ts.waiters.splice(0).forEach((w) => w(tok)); },
      'expired-callback': () => (ts.token = null),
      'error-callback': () => (ts.token = null),
    });
  });
}
function turnstileToken() {
  if (!S.cfg?.turnstileSiteKey) return Promise.resolve(null);
  if (ts.token) return Promise.resolve(ts.token);
  loadTurnstile();
  return new Promise((ok) => { ts.waiters.push(ok); setTimeout(() => ok(null), 20000); });
}
async function addFreeWord(word, handle) {
  setBusy(true);
  const token = await turnstileToken();
  if (S.cfg?.turnstileSiteKey && !token) { setBusy(false); return showError('botFail'); }
  try {
    const res = await fetch('/api/free', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ word, handle, country: S.country, lang: S.lang, turnstile: token }),
    });
    const data = await res.json();
    if (token && window.turnstile) { ts.token = null; window.turnstile.reset(ts.id); } // tokens are single-use
    if (!res.ok) {
      setBusy(false);
      const map = { free_used: 'alreadyUsed', too_many_free: 'tooMany', bot_check: 'botFail', word_not_allowed: 'badWord', bad_handle: 'badHandle' };
      if (data.error === 'free_used') { S.freeUsed = true; S.tier = 5; renderTiers(); }
      return showError(map[data.error] || 'payError');
    }
    store.set('handle', handle || '');
    S.freeUsed = true; S.tier = 5;
    wordLanded(data);
  } catch { setBusy(false); showError('payError'); }
}

async function waitForWord() {
  S.waiting = true;
  $('err').hidden = false;
  $('err').textContent = S.t.confirming;
  for (let i = 0; i < 30; i++) {
    const res = await fetch(`/api/orders/${S.orderId}`).catch(() => null);
    if (res?.status === 200) return wordLanded(await res.json());
    await new Promise((r) => setTimeout(r, 2000));
  }
  S.waiting = false; setBusy(false);
  $('err').textContent = S.t.stillPending;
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
      const n = JSON.parse(e.data).online;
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
  // Tap the globe: it spins and sparkles.
  const globe = $('globe');
  globe.addEventListener('click', () => { globe.classList.remove('spin'); void globe.offsetWidth; globe.classList.add('spin'); sparkle(); });
  if (REDUCED || !matchMedia('(pointer: fine)').matches) return;
  // Desktop: the hero icons drift with the mouse, cards tilt towards it in 3D.
  const orbit = $('orbit');
  window.addEventListener('pointermove', (e) => {
    orbit.style.setProperty('--px', (e.clientX / innerWidth - 0.5).toFixed(3));
    orbit.style.setProperty('--py', (e.clientY / innerHeight - 0.5).toFixed(3));
  }, { passive: true });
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
  S.country = store.get('country') || 'OM';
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
    if (!store.get('country') && S.cfg.country && REGIONS.includes(S.cfg.country)) { S.country = S.cfg.country; $('country').value = S.country; }
  } catch {}
  renderTiers();
  await Promise.all([loadSentence(), loadStats()]);
  renderShare();
  schedulePoll();
  setInterval(() => { if (!document.hidden) loadStats(); }, 30000);
  window.addEventListener('load', initPaddle);
})();

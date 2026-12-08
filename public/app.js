// The Internet Sentence — live site. Talks to the Worker API (/api/*) and Paddle checkout.
import { KEYS, TR, EXTRA, RTL } from './i18n.js';
import { LEGAL_NAV } from './legal-nav.js';
import { giveText, CAUSE_KEYS, CAUSE_ICON } from './giving-i18n.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const fmt = (n) => Number(n || 0).toLocaleString('en-US');
const store = { get: (k) => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch {} } };

const REGIONS = 'AD AE AF AG AI AL AM AO AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BW BY BZ CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GT GU GW GY HK HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG US UY UZ VA VC VE VG VI VN VU WF WS XK YE YT ZA ZM ZW'.split(' ');
const flag = (c) => (c && c.length === 2 ? String.fromCodePoint(...c.toUpperCase().split('').map((ch) => 127397 + ch.charCodeAt(0))) : '');
const PADDLE_LOCALES = new Set(['ar', 'da', 'de', 'en', 'es', 'fr', 'it', 'ja', 'ko', 'nl', 'no', 'pl', 'pt', 'ru', 'sv', 'tr', 'zh-Hans', 'cs', 'hu', 'uk', 'id', 'th', 'vi']);

const S = {
  lang: 'en', t: {}, tier: 2, country: 'OM', draft: '', words: [], total: 0, stats: null, cfg: null,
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
  t.tiers = [t.tier1, t.tier2, t.tier3];
  t.notes = [t.note1, t.note2, t.note3];
  S.t = t;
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
  renderGiving();
}
const money = (cents) => '$' + Math.floor((cents || 0) / 100).toLocaleString('en-US');
function renderGiving() {
  const g = giveText(S.lang);
  $('gTitle').textContent = g.gTitle;
  $('gCharity').textContent = g.gCharity;
  $('gOps').textContent = g.gOps;
  $('gFounder').textContent = g.gFounder;
  $('gSplit').setAttribute('aria-label', `50% ${g.gCharity}, 45% ${g.gOps}, 5% ${g.gFounder}`);
  $('gCauses').innerHTML = CAUSE_KEYS.map((c) => `<span class="cause">${CAUSE_ICON[c]} ${esc(g[c])}</span>`).join('');
  $('gNote').textContent = g.gNote;
  $('gDonatedLabel').textContent = g.gDonated;
  $('gDonated').textContent = money(S.giving?.donatedCents);
  $('gLink').textContent = g.gSeeAll + (RTL.includes(S.lang) ? ' ←' : ' →');
  $('gLink').href = `/transparency?lang=${S.lang}`;
}
function renderLegalLinks() {
  const labels = LEGAL_NAV[S.lang] || LEGAL_NAV.en;
  for (const page of ['terms', 'privacy', 'refund']) {
    const a = $('lnk-' + page);
    a.href = S.lang === 'en' || !LEGAL_NAV[S.lang] ? '/' + page : `/${S.lang}/${page}`;
    a.textContent = labels[page];
  }
  $('lnk-transparency').href = `/transparency?lang=${S.lang}`;
  $('lnk-transparency').textContent = giveText(S.lang).tTitle;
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
  const cls = ['w', w.tier === 10 ? 't10' : w.tier === 5 ? 't5' : '', isNew ? 'new' : '', S.mine && S.mine.number === w.number ? 'mine' : ''].join(' ');
  const by = `#${fmt(w.number)} ${flag(w.country)} ${w.handle ? '@' + w.handle : ''}`;
  return `<span class="${cls}" title="${esc(by)}"><span class="fl" aria-hidden="true">${flag(w.country)}</span>${esc(w.word)}</span> `;
}
function renderWords(newFrom = Infinity) {
  $('words').innerHTML = S.words.map((w) => wordHtml(w, w.number >= newFrom)).join('');
  $('nextNo').textContent = '#' + fmt(S.total + 1);
  $('pTotal').textContent = fmt(S.total);
  renderEarlier();
  renderShare();
}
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
function renderTiers() {
  const t = S.t;
  $('tiers').innerHTML = [2, 5, 10].map((p, i) =>
    `<button type="button" class="tier ${p === 10 ? 'gold' : ''}" data-tier="${p}" aria-pressed="${p === S.tier}"><strong dir="ltr">$${p}</strong><span>${esc(t.tiers[i])}</span></button>`
  ).join('');
  $('tierNote').textContent = t.notes[[2, 5, 10].indexOf(S.tier)];
  $('addBtn').textContent = S.busy ? '…' : `${t.add} \u2066$${S.tier}\u2069`;
  renderPreview();
}
$('tiers').addEventListener('click', (e) => {
  const b = e.target.closest('[data-tier]');
  if (!b) return;
  S.tier = Number(b.dataset.tier);
  renderTiers();
});
$('word').addEventListener('input', (e) => { S.draft = e.target.value; renderPreview(); });
$('country').addEventListener('change', (e) => { S.country = e.target.value; store.set('country', S.country); });

// ───────── stats ─────────
function renderStats() {
  const s = S.stats;
  if (!s) return;
  $('sWords').textContent = fmt(s.total_words);
  $('sCountries').textContent = fmt(s.countries);
  $('sRaised').textContent = '$' + fmt(s.raised_usd);
  $('sGold').textContent = fmt(s.gold_words);
  $('goldBox').hidden = !s.goldToday?.length;
  $('gold').innerHTML = (s.goldToday || []).map((g) => `<div class="row"><span class="goldw">${esc(g.word)}</span><span class="mono" dir="ltr" style="font-size:14px;color:var(--muted)">${flag(g.country)} ${g.handle ? '@' + esc(g.handle) : ''}</span></div>`).join('');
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
  $('copy').onclick = async () => {
    try { await navigator.clipboard.writeText(link); } catch {}
    $('copy').textContent = t.copied;
    setTimeout(() => ($('copy').textContent = S.t.copy), 1800);
  };
}

// ───────── music & sound ─────────
const audio = { ctx: null, master: null, loop: null, on: false };
function note(f, at, len, type, vol) {
  const c = audio.ctx, o = c.createOscillator(), g = c.createGain();
  o.type = type; o.frequency.value = f;
  g.gain.setValueAtTime(0.0001, at);
  g.gain.exponentialRampToValueAtTime(vol, at + 0.02);
  g.gain.exponentialRampToValueAtTime(0.0001, at + len);
  o.connect(g); g.connect(audio.master); o.start(at); o.stop(at + len + 0.05);
}
function startMusic() {
  try {
    const AC = window.AudioContext || window.webkitAudioContext;
    audio.ctx = new AC();
    audio.master = audio.ctx.createGain();
    audio.master.gain.value = 0.5;
    audio.master.connect(audio.ctx.destination);
    const chords = [[261.6, 329.6, 392, 493.9], [220, 261.6, 329.6, 392], [174.6, 220, 261.6, 329.6], [196, 246.9, 293.7, 349.2]];
    let step = 0;
    audio.loop = setInterval(() => {
      const t = audio.ctx.currentTime + 0.05, ch = chords[Math.floor(step / 8) % 4];
      note(ch[[0, 1, 2, 3, 2, 1, 2, 3][step % 8]] * 2, t, 0.35, 'triangle', 0.07);
      if (step % 8 === 0) note(ch[0] / 2, t, 1.8, 'sine', 0.12);
      if (step % 4 === 2) note(90, t, 0.12, 'square', 0.015);
      step++;
    }, 230);
    audio.on = true;
  } catch { audio.on = false; }
}
function stopMusic() { clearInterval(audio.loop); try { audio.ctx?.close(); } catch {} audio.ctx = null; audio.on = false; }
function blip(tier) {
  if (!audio.ctx) return;
  const t = audio.ctx.currentTime + 0.02;
  (tier === 10 ? [784, 988, 1175, 1568] : tier === 5 ? [659, 880, 1047] : [880]).forEach((f, i) => note(f, t + i * 0.08, 0.3, 'sine', 0.1));
}
function renderSound() {
  $('sound').setAttribute('aria-pressed', String(audio.on));
  $('eq').hidden = !audio.on;
  $('note').style.display = audio.on ? 'none' : '';
  $('soundLabel').textContent = audio.on ? S.t.soundOn : S.t.soundOff;
}
$('sound').onclick = () => { audio.on ? stopMusic() : startMusic(); renderSound(); };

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
async function poll() {
  const last = S.words.at(-1)?.number || 0;
  try {
    const r = await fetch(`/api/sentence?after=${last}&limit=20`).then((x) => x.json());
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

async function addWord() {
  showError(null);
  const word = S.draft.replace(/\s+/g, '').slice(0, 20);
  if (!word) return $('word').focus();
  initPaddle();
  if (!S.paddleReady) return showError('notReady');
  setBusy(true);
  try {
    const res = await fetch('/api/orders', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ word, tier: S.tier, country: S.country, lang: S.lang }),
    });
    const data = await res.json();
    if (!res.ok) { setBusy(false); return showError(data.error === 'payments_not_configured' ? 'notReady' : 'payError'); }
    S.orderId = data.orderId;
    window.Paddle.Checkout.open({
      items: [{ priceId: data.priceId, quantity: 1 }],
      customData: { order_id: data.orderId },
      settings: { displayMode: 'overlay', theme: 'dark', locale: PADDLE_LOCALES.has(S.lang) ? S.lang : S.lang === 'zh' ? 'zh-Hans' : 'en' },
    });
  } catch { setBusy(false); showError('payError'); }
}
$('addBtn').onclick = addWord;

/** After payment, Paddle tells our server by webhook. We wait for the word to exist (usually 1–5 s). */
async function waitForWord() {
  S.waiting = true;
  $('err').hidden = false;
  $('err').textContent = S.t.confirming;
  for (let i = 0; i < 30; i++) {
    const res = await fetch(`/api/orders/${S.orderId}`).catch(() => null);
    if (res?.status === 200) {
      const d = await res.json();
      S.mine = { number: d.number, word: d.word };
      S.total = Math.max(S.total, d.total);
      S.draft = ''; $('word').value = '';
      S.waiting = false; setBusy(false); showError(null);
      await poll();
      renderWords(d.number);
      celebrate();
      loadStats();
      $('share').scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }
    await new Promise((r) => setTimeout(r, 2000));
  }
  S.waiting = false; setBusy(false);
  $('err').textContent = S.t.stillPending;
}

function celebrate() {
  const colors = ['#F2C14E', '#E0533D', '#9ED9B8', '#8FB8F2', '#F4A7A0'];
  $('confetti').innerHTML = Array.from({ length: 24 }, (_, i) => `<span class="conf" style="left:${(i * 41) % 100}%;background:${colors[i % 5]};animation-delay:${(i % 6) * 0.07}s"></span>`).join('');
  setTimeout(() => ($('confetti').innerHTML = ''), 1800);
  blip(10);
}

// ───────── decoration ─────────
function decorate() {
  const fw = ['hello', 'مرحبا', 'hola', '你好', 'coffee', 'GOAL', 'forever', 'yalla', 'moon', 'bonjour'];
  $('floaters').innerHTML = fw.map((w, i) => `<span class="float" style="left:${(i * 37) % 92}%;top:${(i * 53) % 80}%;font-size:${22 + (i % 4) * 12}px;animation-delay:${-i * 0.7}s">${w}</span>`).join('');
  const f = REGIONS.filter((_, i) => i % 3 === 0).map(flag).join('</span><span>');
  $('flags').innerHTML = `<span>${f}</span><span>${f}</span>`;
}

// ───────── start ─────────
(async function start() {
  S.country = store.get('country') || 'OM';
  decorate();
  renderLangSelect();
  setLang(pickLang());
  $('lang').value = S.lang;
  try {
    S.cfg = await fetch('/api/config').then((x) => x.json());
    if (S.cfg.contactEmail) { $('contact').href = 'mailto:' + S.cfg.contactEmail; $('contact').hidden = false; }
    if (!store.get('country') && S.cfg.country && REGIONS.includes(S.cfg.country)) { S.country = S.cfg.country; $('country').value = S.country; }
  } catch {}
  fetch('/api/giving').then((x) => x.json()).then((g) => { S.giving = g; renderGiving(); }).catch(() => {});
  await Promise.all([loadSentence(), loadStats()]);
  renderShare();
  setInterval(poll, 4000);
  setInterval(loadStats, 30000);
  window.addEventListener('load', initPaddle);
})();

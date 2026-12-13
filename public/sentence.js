// The whole sentence, as the pages of a book you can zoom into like a map.
//
// The sentence is cut into pages of 500 words (the server's /api/chunk/:p). Pages sit in a grid;
// from far away each page is drawn as lines of "text" with the gold words lit up (positions come
// from /api/overview, so nothing else is downloaded), and a page's real words are fetched only
// when you zoom close enough to it. Full pages never change, so they're cached hard; the last page
// grows live. Links like /sentence#1234 fly straight to word 1234.
import { TR, RTL, ANON_LABEL, MORE_KEYS, MORE_T, SENT_KEYS, SENT_T, SEAT_KEYS, SEAT_T } from './i18n.js';
import { ensureFlags } from './flags.js';
import { audio, startMusic, stopMusic } from './music.js';

const $ = (id) => document.getElementById(id);
const store = { get: (k) => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch {} } };
const REGIONS = 'AD AE AF AG AI AL AM AO AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BW BY BZ CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GT GU GW GY HK HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG US UY UZ VA VC VE VG VI VN VU WF WS XK YE YT ZA ZM ZW'.split(' ');
const fmt = (n) => Number(n).toLocaleString('en-US');
const flag = (cc) => (cc === 'XX' ? '🌍' : /^[A-Z]{2}$/.test(cc || '') ? String.fromCodePoint(...[...cc].map((c) => 0x1f1e6 + c.charCodeAt(0) - 65)) : '');
const FONT = "'Twemoji Country Flags','Space Grotesk','Noto Sans','IBM Plex Sans Arabic','Noto Sans SC','Noto Sans JP','Noto Sans KR','Noto Sans Devanagari','Noto Sans Bengali','Noto Sans Thai',system-ui,sans-serif";
const MILESTONES = [1, 100, 1000, 10000, 100000, 1000000];
const MS = new Set(MILESTONES);
const GOLD = '#F2C14E', RED = '#E0533D', DARK = '#16140F';

// ───────── language ─────────
const S = { lang: 'en', t: {}, ov: null, last: 0, total: 0, pages: 0, cols: 1, chunks: new Map(), cc: '', mine: null, live: false, reading: false };
function pickLang() {
  const q = new URLSearchParams(location.search).get('lang');
  if (q && TR[q]) return q;
  const saved = store.get('lang');
  if (saved && TR[saved]) return saved;
  for (const l of navigator.languages || ['en']) { const b = l.toLowerCase().split('-')[0]; if (TR[b]) return b; if (b === 'tl') return 'fil'; }
  return 'en';
}
function setLang(lang) {
  S.lang = TR[lang] ? lang : 'en';
  const t = {};
  const more = MORE_T[S.lang] || MORE_T.en, sent = SENT_T[S.lang] || SENT_T.en;
  MORE_KEYS.forEach((k, i) => (t[k] = more[i] ?? MORE_T.en[i]));
  SENT_KEYS.forEach((k, i) => (t[k] = sent[i] ?? SENT_T.en[i]));
  const seat = SEAT_T[S.lang] || SEAT_T.en;
  SEAT_KEYS.forEach((k, i) => (t[k] = (seat[i] ?? SEAT_T.en[i]).replace(/#\{m\}/g, '\u2066#{m}\u2069')));
  S.t = t;
  document.documentElement.lang = S.lang;
  document.documentElement.dir = RTL.includes(S.lang) ? 'rtl' : 'ltr';
  document.title = `${t.pageTitle} — The Internet Sentence`;
  $('homeL').textContent = t.home; $('pageTitle').textContent = t.pageTitle;
  $('goL').textContent = t.goTo; $('goB').textContent = t.go;
  $('mineL').textContent = t.myWord; $('liveL').textContent = t.live; $('readL').textContent = t.read; $('posterL').textContent = t.poster;
  $('zin').setAttribute('aria-label', t.zoomIn); $('zout').setAttribute('aria-label', t.zoomOut); $('fit').setAttribute('aria-label', t.fit);
  $('zin').title = t.zoomIn; $('zout').title = t.zoomOut; $('fit').title = t.fit;
  $('loading').textContent = t.loading;
  $('homeLink').href = `/?lang=${S.lang}`;
}
let dn = null;
const cname = (cc) => { if (cc === 'XX') return ''; try { dn ??= new Intl.DisplayNames([S.lang], { type: 'region' }); return dn.of(cc) || cc; } catch { return cc; } };

// ───────── geometry: pages in a grid, words flowing inside each page ─────────
const PAGE = 500, PAD = 70, PW = 1800, PH = 1500, GAP = 170;
const OW = PW + 2 * PAD, OH = PH + 2 * PAD, CW = OW + GAP, CH = OH + GAP;
const BASE = 28, LINE = 1.55, READ_Z = 22 / BASE;    // READ_Z: the zoom where text is comfortable to read
const pageOf = (n) => Math.floor((n - 1) / PAGE);
const pagePos = (p) => ({ x: (p % S.cols) * CW, y: Math.floor(p / S.cols) * CH });
const rows = () => Math.ceil(S.pages / S.cols);
const worldW = () => Math.min(S.pages, S.cols) * CW - GAP;
const worldH = () => rows() * CH - GAP;
const mx = document.createElement('canvas').getContext('2d');   // for measuring text

/** A page's words plus any open milestone seat in its range, as a gold "?" in its place. */
function withSeats(ch) {
  const a = ch.p * PAGE + 1, b = a + PAGE - 1, seats = (S.ov?.open || []).filter((m) => m >= a && m <= b);
  if (!seats.length) return ch.words;
  return [...ch.words, ...seats.map((m) => ({ number: m, word: `#${fmt(m)} ?`, tier: 10, country: '', seat: true }))].sort((x, y) => x.number - y.number);
}
function layoutChunk(ch) {
  const pp = pagePos(ch.p);
  let font = BASE;
  for (let tries = 0; tries < 8; tries++) {
    const items = [], lh = font * LINE, sp = font * 0.34;
    let x = 0, y = 0;
    for (const w of withSeats(ch)) {
      const ms = MS.has(w.number), f = w.tier === 5 ? font * 1.25 : font;
      mx.font = `${w.tier || ms ? 700 : 500} ${f}px ${FONT}`;
      const tw = mx.measureText(w.word).width, pad = w.tier === 10 || ms ? font * 0.2 : 0;
      const ww = pad * 2 + tw + font * 0.66;                   // the word, its highlight and a small flag
      if (x > 0 && x + ww > PW) { x = 0; y += lh; }
      items.push({ w, f, tw, ww, pad, ms, ax: pp.x + PAD + x, ay: pp.y + PAD + y });
      x += ww + sp;
    }
    if (y + lh <= PH || font < 9) { ch.font = font; ch.lh = lh; ch.items = items; ch.by = new Map(items.map((it) => [it.w.number, it])); return; }
    font *= Math.sqrt(PH / (y + lh)) * 0.97;                   // a page of long words gets a smaller font
  }
}
/** Where word n sits: exactly if its page is loaded, otherwise an estimate inside its page. */
function wordPos(n) {
  const ch = S.chunks.get(pageOf(n));
  const it = ch?.by?.get(n);
  if (it) return { x: it.ax + it.ww / 2, y: it.ay + ch.lh / 2, exact: true };
  const pp = pagePos(pageOf(n)), i = (n - 1) % PAGE;
  return { x: pp.x + PAD + ((i % 14) + 0.5) * (PW / 14), y: pp.y + PAD + (Math.floor(i / 14) + 0.5) * (PH / 36), exact: false };
}

// ───────── camera ─────────
const stage = $('stage'), cv = $('cv'), g = cv.getContext('2d');
let W = 0, H = 0, DPR = 1, dirty = true, anim = null;
const cam = { x: 0, y: 0, z: 0.1 };
const toScreen = (x, y) => [(x - cam.x) * cam.z + W / 2, (y - cam.y) * cam.z + H / 2];
const toWorld = (x, y) => [(x - W / 2) / cam.z + cam.x, (y - H / 2) / cam.z + cam.y];
const fitZ = () => Math.min(W / (worldW() * 1.08), H / (worldH() * 1.08));
const clampZ = (z) => Math.min(3, Math.max(fitZ() * 0.5, z));
function resize() {
  DPR = Math.min(2, devicePixelRatio || 1);
  W = stage.clientWidth; H = stage.clientHeight;
  cv.width = Math.round(W * DPR); cv.height = Math.round(H * DPR);
  sizeMini(); dirty = true;
}
function fitAll() { flyTo({ x: worldW() / 2, y: worldH() / 2 }, fitZ()); }
function zoomAt(sx, sy, k) {
  const [wx, wy] = toWorld(sx, sy);
  cam.z = clampZ(cam.z * k);
  cam.x = wx - (sx - W / 2) / cam.z; cam.y = wy - (sy - H / 2) / cam.z;
  dirty = true;
}
/** Smooth flight: zoom out enough to see both ends when the jump is far, then in. */
function flyTo(target, z1, ms) {
  const from = { x: cam.x, y: cam.y, z: cam.z }, dist = Math.hypot(target.x - from.x, target.y - from.y);
  const zMid = Math.min(from.z, z1, (Math.min(W, H) * 0.9) / Math.max(dist, 1));
  const dur = ms ?? Math.min(1800, 500 + Math.log2(1 + dist * from.z / Math.max(W, 1)) * 260);
  anim = { from, target, z1, zMid, t0: performance.now(), dur };
  dirty = true;
}
function stepAnim(now) {
  if (!anim) return;
  const k = Math.min(1, (now - anim.t0) / anim.dur), e = k < 0.5 ? 4 * k * k * k : 1 - (-2 * k + 2) ** 3 / 2;
  const lz0 = Math.log(anim.from.z), lzm = Math.log(anim.zMid), lz1 = Math.log(anim.z1);
  const lz = e < 0.5 ? lz0 + (lzm - lz0) * (e * 2) : lzm + (lz1 - lzm) * ((e - 0.5) * 2);
  cam.z = Math.exp(lz);
  cam.x = anim.from.x + (anim.target.x - anim.from.x) * e;
  cam.y = anim.from.y + (anim.target.y - anim.from.y) * e;
  if (k >= 1) anim = null;
  dirty = true;
}

// ───────── pages: fetched when you get close ─────────
const inflight = new Set();
async function loadPage(p) {
  inflight.add(p);
  try {
    // The page's version is part of the address, so the browser may keep a page until it changes.
    const v = S.ov?.pages?.[p];
    const r = await fetch(`/api/chunk/${p}${v !== undefined ? `?v=${v}` : ''}`).then((x) => { if (!x.ok) throw 0; return x.json(); });
    const ch = { p, words: r.words || [], full: !!r.full };
    layoutChunk(ch);
    S.chunks.set(p, ch);
    if (S.chunks.size > 400) for (const k of S.chunks.keys()) { if (Math.abs(k - p) > 150) S.chunks.delete(k); if (S.chunks.size <= 300) break; }
    // The page we were flying to has arrived: aim at the word's exact place (mid-flight, or with a short hop).
    if (S.target && pageOf(S.target) === p && !S.userMoved) { const pos = wordPos(S.target); if (anim) anim.target = pos; else flyTo(pos, Math.max(cam.z, READ_Z), 450); }
  } catch { S.chunks.set(p, { p, err: performance.now() }); }
  finally { inflight.delete(p); dirty = true; }
}
function requestPages(list) {
  const [cx, cy] = [cam.x, cam.y];
  list.sort((a, b) => { const A = pagePos(a), B = pagePos(b); return Math.hypot(A.x - cx, A.y - cy) - Math.hypot(B.x - cx, B.y - cy); });
  for (const p of list) {
    if (inflight.size >= 4) break;
    const ch = S.chunks.get(p);
    if (inflight.has(p) || (ch && !ch.err) || (ch?.err && performance.now() - ch.err < 8000)) continue;
    loadPage(p);
  }
}
/** Sorted number lists → how many fall in [a, b]: binary search, so a million gold words stay cheap. */
function rangeIn(arr, a, b) {
  let lo = 0, hi = arr.length;
  while (lo < hi) { const m = (lo + hi) >> 1; arr[m] < a ? (lo = m + 1) : (hi = m); }
  const out = [];
  for (let i = lo; i < arr.length && arr[i] <= b; i++) out.push(arr[i]);
  return out;
}

// ───────── drawing ─────────
let C = {};
function readColors() {
  const cs = getComputedStyle(document.documentElement), v = (k) => cs.getPropertyValue(k).trim();
  C = { bg: v('--bg') || DARK, ink: v('--ink') || '#F1EADB', panel: v('--panel'), muted: v('--muted'), line: v('--line') };
  dirty = true;
}
const trophy = new Image(); trophy.src = '/icons/trophy.webp'; trophy.onload = () => (dirty = true);
const crown = new Image(); crown.src = '/icons/crown.webp';
let pins = [];               // clickable markers drawn this frame
const flashes = new Map();   // new live words glow for a moment
let hoverN = 0;

function draw(now) {
  g.setTransform(DPR, 0, 0, DPR, 0, 0);
  g.direction = 'ltr';                           // the sentence and its numbers read left to right in every language
  g.fillStyle = C.bg; g.fillRect(0, 0, W, H);
  pins = [];
  if (!S.pages) return;
  const [x0, y0] = toWorld(0, 0), [x1, y1] = toWorld(W, H);
  const c0 = Math.max(0, Math.floor(x0 / CW)), c1 = Math.min(S.cols - 1, Math.floor(x1 / CW));
  const r0 = Math.max(0, Math.floor(y0 / CH)), r1 = Math.min(rows() - 1, Math.floor(y1 / CH));
  const want = [];
  for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) { const p = r * S.cols + c; if (p < S.pages) drawPage(p, want, now); }
  drawPins();
  requestPages(want);
  drawMini();
}
function drawPage(p, want, now) {
  const pp = pagePos(p), [sx, sy] = toScreen(pp.x, pp.y), sw = OW * cam.z, sh = OH * cam.z, z = cam.z;
  const off = Math.max(1.5, 14 * z);
  g.fillStyle = GOLD; g.fillRect(sx + off, sy + off, sw, sh);
  g.fillStyle = C.ink; g.fillRect(sx, sy, sw, sh);
  if (sw < 6) return;
  const ch = S.chunks.get(p), loaded = ch && ch.items;
  const fs = (loaded ? ch.font : BASE) * z;
  if (fs >= 4.5 && !loaded) want.push(p);
  const count = Math.min(PAGE, S.last - p * PAGE);
  if (loaded && fs >= 6) drawWords(ch, now);
  else {
    if (loaded && fs >= 1.4) drawBars(ch); else drawTexture(p, count, sx, sy, sw);
    drawDots(p);
  }
  if (sw > 140) {                                   // page label: the word numbers it holds
    g.fillStyle = C.bg; g.globalAlpha = 0.55; g.textAlign = 'left'; g.textBaseline = 'alphabetic';
    g.font = `700 ${Math.max(10, Math.min(26, 24 * z * 2.2))}px 'Space Grotesk',monospace`;
    g.fillText(`#${fmt(p * PAGE + 1)}–#${fmt(p * PAGE + Math.max(count, 1))}`, sx + PAD * z, sy + sh - 22 * z);
    g.globalAlpha = 1;
  }
}
function drawTexture(p, count, sx, sy, sw) {
  const lines = sw < 40 ? 8 : 36, full = Math.ceil((count / PAGE) * lines), z = cam.z;
  const lx = sx + PAD * z, lw = PW * z, step = (PH * z) / lines, th = Math.max(1, step * 0.42);
  g.fillStyle = C.bg; g.globalAlpha = 0.3;
  for (let i = 0; i < full; i++) {
    const w = i === full - 1 ? lw * (((count / PAGE) * lines) % 1 || 1) : lw * (0.82 + 0.18 * ((i * 7919) % 13) / 13);
    g.fillRect(lx, sy + PAD * z + i * step, w, th);
  }
  g.globalAlpha = 1;
}
function inCountry(w) { return !S.cc || w.country === S.cc; }
function drawBars(ch) {
  const z = cam.z, h = Math.max(1, ch.lh * 0.5 * z);
  for (const it of ch.items) {
    const [x, y] = toScreen(it.ax, it.ay + ch.lh * 0.25);
    const on = inCountry(it.w);
    g.globalAlpha = S.cc ? (on ? 1 : 0.15) : 1;
    g.fillStyle = it.ms || it.w.tier === 10 ? GOLD : S.cc && on ? RED : C.bg;
    if (!(it.ms || it.w.tier === 10) && !(S.cc && on)) g.globalAlpha *= it.w.tier === 5 ? 0.85 : 0.4;
    g.fillRect(x, y, Math.max(1, it.ww * z), h);
  }
  g.globalAlpha = 1;
}
function drawDots(p) {
  const a = p * PAGE + 1, b = a + PAGE - 1, r = Math.max(2.2, 9 * cam.z);
  const dot = (n, col, rr) => { const pos = wordPos(n), [x, y] = toScreen(pos.x, pos.y); g.beginPath(); g.arc(x, y, rr, 0, 7); g.fillStyle = col; g.fill(); };
  if (S.cc && S.ov?.mine) { g.globalAlpha = 0.35; for (const n of rangeIn(S.ov.gold, a, b)) dot(n, GOLD, r); g.globalAlpha = 1; for (const n of rangeIn(S.ov.mine, a, b)) dot(n, RED, r * 1.1); }
  else for (const n of rangeIn(S.ov?.gold || [], a, b)) { dot(n, DARK, r + 1.5); dot(n, GOLD, r); }
}
function drawWords(ch, now) {
  const z = cam.z, lh = ch.lh * z, [, top] = toWorld(0, -lh), [, bottom] = toWorld(0, H + lh);
  g.textBaseline = 'alphabetic'; g.textAlign = 'left';
  for (const it of ch.items) {
    if (it.ay < top - ch.lh || it.ay > bottom) continue;
    const [x, y] = toScreen(it.ax, it.ay), f = it.f * z, base = y + lh * 0.7, w = it.w;
    if (x > W || x + it.ww * z < 0) continue;
    const on = inCountry(w);
    g.globalAlpha = on ? 1 : 0.16;
    if (w.seat) {                                     // an open milestone seat: waiting for a gold word
      const pulse = 0.5 + 0.5 * Math.sin(now / 300);
      g.fillStyle = `rgba(242,193,78,${0.25 + 0.2 * pulse})`; g.fillRect(x, y + lh * 0.12, (it.tw + it.pad * 2) * z, lh * 0.76);
      g.setLineDash([6, 4]); g.strokeStyle = GOLD; g.lineWidth = Math.max(2, f * 0.08);
      g.strokeRect(x, y + lh * 0.12, (it.tw + it.pad * 2) * z, lh * 0.76); g.setLineDash([]);
      g.font = `700 ${f}px ${FONT}`; g.fillStyle = C.bg; g.fillText(w.word, x + it.pad * z, base);
      if (trophy.complete && f >= 8) g.drawImage(trophy, x + (it.tw + it.pad * 2) * z - f * 0.35, y - f * 0.15, f * 0.75, f * 0.75);
      continue;
    }
    if (it.ms || w.tier === 10) {                    // gold and milestone words sit on a coloured block
      if (it.ms) { const gr = g.createLinearGradient(x, 0, x + (it.tw + it.pad * 2) * z, 0); ['#FFC93C', '#FF7A7A', '#5AA9FF', '#3FD49A'].forEach((c, i) => gr.addColorStop(i / 3, c)); g.fillStyle = gr; }
      else g.fillStyle = GOLD;
      g.fillRect(x, y + lh * 0.12, (it.tw + it.pad * 2) * z, lh * 0.76);
    }
    const fl = flashes.get(w.number);
    if (fl && now - fl < 2500) { g.fillStyle = `rgba(63,212,154,${0.55 * (1 - (now - fl) / 2500)})`; g.fillRect(x - 4, y + lh * 0.08, it.ww * z + 8, lh * 0.84); }
    g.font = `${w.tier || it.ms ? 700 : 500} ${f}px ${FONT}`;
    g.fillStyle = it.ms || w.tier === 10 ? DARK : C.bg;
    g.fillText(w.word, x + it.pad * z, base);
    if (f >= 9) { g.font = `${f * 0.55}px ${FONT}`; g.fillText(flag(w.country), x + (it.tw + it.pad * 2) * z + 3, base - f * 0.38); }
    if (it.ms && trophy.complete && f >= 8) g.drawImage(trophy, x + (it.tw + it.pad * 2) * z - f * 0.35, y - f * 0.15, f * 0.75, f * 0.75);
    if (S.cc && on) { g.fillStyle = RED; g.fillRect(x, base + f * 0.18, it.tw * z + it.pad * 2 * z, Math.max(2, f * 0.08)); }
    if (S.mine && w.number === S.mine.number) { g.strokeStyle = RED; g.lineWidth = Math.max(2, f * 0.08); g.strokeRect(x - 4, y + lh * 0.06, it.ww * z + 8, lh * 0.88); }
    if (S.reading && w.number === S.readN) { g.fillStyle = GOLD; g.fillRect(x, base + f * 0.22, it.ww * z, Math.max(3, f * 0.12)); }
  }
  g.globalAlpha = 1;
  if (S.hl && performance.now() < S.hl.until && ch.by.has(S.hl.n)) {   // the word you came for
    const it = ch.by.get(S.hl.n), [x, y] = toScreen(it.ax, it.ay), pulse = 0.5 + 0.5 * Math.sin(now / 160);
    g.strokeStyle = RED; g.lineWidth = 3 + pulse * 3;
    g.strokeRect(x - 10, y - 6, it.ww * z + 20, ch.lh * z + 12);
  }
}
function drawPins() {
  const fsNow = BASE * cam.z;
  const pin = (n, label, col, img) => {
    const pos = wordPos(n), [x, y] = toScreen(pos.x, pos.y);
    if (x < -60 || y < -60 || x > W + 60 || y > H + 60) return;
    if (fsNow >= 6 && pos.exact) return;            // the word itself is readable: no pin needed
    g.font = "700 12px 'Space Grotesk',monospace"; g.textAlign = 'center'; g.textBaseline = 'middle';
    const tw = g.measureText(label).width + 16, bx = x - tw / 2, by = y - 44;
    g.fillStyle = DARK; g.fillRect(bx + 3, by + 3, tw, 22);
    g.fillStyle = col; g.fillRect(bx, by, tw, 22);
    g.fillStyle = DARK; g.fillText(label, x, by + 11.5);
    g.beginPath(); g.moveTo(x - 6, by + 22); g.lineTo(x + 6, by + 22); g.lineTo(x, y - 6); g.closePath(); g.fill();
    if (img?.complete) g.drawImage(img, bx - 18, by - 10, 26, 26);
    pins.push({ n, x0: bx - 18, y0: by - 10, x1: bx + tw, y1: y });
  };
  for (const n of S.ov?.ms || []) pin(n, n === 1 ? `#1 · ${S.t.msFirst}` : `#${fmt(n)}`, GOLD, trophy);
  for (const n of S.ov?.open || []) pin(n, `#${fmt(n)} ?`, '#FFE7A3', trophy);
  if (S.mine && S.mine.number <= S.last) pin(S.mine.number, S.t.myWord, '#FF9E9E', null);
}

// ───────── mini-map ─────────
const mini = $('mini'), mg = mini.getContext('2d');
let MW = 180, MH = 120;
function sizeMini() {
  if (!S.pages) return;
  const ar = worldW() / worldH(), max = W < 640 ? 110 : 170;
  MW = ar >= 1 ? max : Math.max(40, max * ar); MH = ar >= 1 ? Math.max(40, max / ar) : max;
  mini.style.width = MW + 'px'; mini.style.height = MH + 'px';
  mini.width = Math.round(MW * DPR); mini.height = Math.round(MH * DPR);
}
function drawMini() {
  if (!S.pages) return;
  const k = Math.min(MW / worldW(), MH / worldH());
  mg.setTransform(DPR, 0, 0, DPR, 0, 0);
  mg.fillStyle = C.panel || C.bg; mg.fillRect(0, 0, MW, MH);
  mg.fillStyle = C.ink;
  for (let p = 0; p < S.pages; p++) { const pp = pagePos(p); mg.fillRect(pp.x * k, pp.y * k, Math.max(1, OW * k), Math.max(1, OH * k)); }
  const lit = S.cc && S.ov?.mine ? S.ov.mine : S.ov?.gold || [];
  mg.fillStyle = S.cc ? RED : GOLD;
  const stride = Math.max(1, Math.floor(lit.length / 3000));
  for (let i = 0; i < lit.length; i += stride) { const pos = wordPos(lit[i]); mg.fillRect(pos.x * k - 1, pos.y * k - 1, 2.5, 2.5); }
  const [x0, y0] = toWorld(0, 0), [x1, y1] = toWorld(W, H);
  mg.strokeStyle = RED; mg.lineWidth = 2;
  mg.strokeRect(Math.max(1, x0 * k), Math.max(1, y0 * k), Math.min(MW - 2, (x1 - x0) * k), Math.min(MH - 2, (y1 - y0) * k));
}
function miniJump(e) {
  const r = mini.getBoundingClientRect(), k = Math.min(MW / worldW(), MH / worldH());
  cam.x = (e.clientX - r.left) / k; cam.y = (e.clientY - r.top) / k;
  userMoved(); dirty = true;
}
mini.addEventListener('pointerdown', (e) => { e.stopPropagation(); mini.setPointerCapture(e.pointerId); miniJump(e); });
mini.addEventListener('pointermove', (e) => { if (mini.hasPointerCapture(e.pointerId)) miniJump(e); });

// ───────── the writer card (gold and milestone words) ─────────
const tip = document.createElement('div');
tip.id = 'wtip'; tip.hidden = true; tip.setAttribute('role', 'tooltip');
tip.innerHTML = '<img class="tcr" width="40" height="40" alt=""><span class="tfl"></span><div><div class="tms"></div><bdi class="th"></bdi><div class="tc"></div><div class="tn mono" dir="ltr"></div></div>';
document.body.appendChild(tip);
function hitWord(sx, sy) {
  if (BASE * cam.z < 6) return null;
  const [wx, wy] = toWorld(sx, sy), col = Math.floor(wx / CW), row = Math.floor(wy / CH);
  if (col < 0 || col >= S.cols || row < 0) return null;
  const ch = S.chunks.get(row * S.cols + col);
  if (!ch?.items) return null;
  for (const it of ch.items) if (wx >= it.ax && wx <= it.ax + it.ww && wy >= it.ay && wy <= it.ay + ch.lh) return { it, ch };
  return null;
}
function showCard(hit) {
  const { it, ch } = hit, w = it.w;
  if (!(w.tier === 10 || it.ms)) return hideCard();
  hoverN = w.number;
  if (w.seat) {
    tip.querySelector('.tcr').src = '/icons/trophy.webp';
    tip.querySelector('.tfl').textContent = '';
    tip.querySelector('.tms').textContent = `${S.t.msWord} #${fmt(w.number)}`;
    const hs = tip.querySelector('.th'); hs.textContent = S.t.msTake.replace('{m}', fmt(w.number)); hs.classList.remove('anon');
    tip.querySelector('.tc').textContent = S.t.msWaiting.replace('{m}', fmt(w.number));
    tip.querySelector('.tn').textContent = '';
    return placeCard(it, ch);
  }
  tip.querySelector('.tcr').src = it.ms ? '/icons/trophy.webp' : '/icons/crown.webp';
  tip.querySelector('.tfl').textContent = flag(w.country);
  tip.querySelector('.tms').textContent = it.ms ? (w.number === 1 ? S.t.msFirst : `${S.t.msWord} #${fmt(w.number)}`) : '';
  const h = tip.querySelector('.th');
  h.textContent = w.handle ? '@' + w.handle : (ANON_LABEL[S.lang] || ANON_LABEL.en);
  h.classList.toggle('anon', !w.handle);
  tip.querySelector('.tc').textContent = cname(w.country);
  tip.querySelector('.tn').textContent = '#' + fmt(w.number);
  placeCard(it, ch);
}
function placeCard(it, ch) {
  tip.dir = RTL.includes(S.lang) ? 'rtl' : 'ltr';
  tip.hidden = false;
  const r = stage.getBoundingClientRect(), [x, y] = toScreen(it.ax, it.ay);
  const cx = r.left + x + (it.ww * cam.z) / 2, tw = tip.offsetWidth, th = tip.offsetHeight;
  const left = Math.min(Math.max(8, cx - tw / 2), innerWidth - tw - 8);
  let top = r.top + y - th - 14, below = false;
  if (top < 8) { top = r.top + y + ch.lh * cam.z + 14; below = true; }
  tip.style.left = left + 'px'; tip.style.top = top + 'px';
  tip.style.setProperty('--ax', Math.min(Math.max(16, cx - left), tw - 16) + 'px');
  tip.classList.toggle('below', below);
}
function hideCard() { hoverN = 0; tip.hidden = true; }

// ───────── moving around: drag, pinch, wheel, keys ─────────
const ptrs = new Map();
let moved = false, pinch = null, downAt = null;
function userMoved() {
  anim = null; S.userMoved = true;
  if (S.live) setLive(false);
  if (S.reading) stopRead();
}
const local = (e) => { const r = cv.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
cv.addEventListener('pointerdown', (e) => {
  cv.setPointerCapture(e.pointerId);
  ptrs.set(e.pointerId, local(e));
  moved = false; downAt = local(e);
  if (ptrs.size === 2) {
    const [a, b] = [...ptrs.values()];
    pinch = { d: Math.hypot(a[0] - b[0], a[1] - b[1]), z: cam.z, mid: toWorld((a[0] + b[0]) / 2, (a[1] + b[1]) / 2) };
  }
});
cv.addEventListener('pointermove', (e) => {
  const p = local(e);
  if (!ptrs.has(e.pointerId)) {                   // mouse hover: the writer card
    if (e.pointerType === 'mouse') { const h = hitWord(p[0], p[1]); h && (h.it.w.tier === 10 || h.it.ms) ? showCard(h) : hideCard(); cv.style.cursor = h && (h.it.w.tier === 10 || h.it.ms) ? 'help' : ''; }
    return;
  }
  const prev = ptrs.get(e.pointerId);
  ptrs.set(e.pointerId, p);
  if (downAt && Math.hypot(p[0] - downAt[0], p[1] - downAt[1]) > 5 && !moved) { moved = true; userMoved(); stage.classList.add('drag'); hideCard(); }
  if (!moved) return;
  if (ptrs.size === 1) { cam.x -= (p[0] - prev[0]) / cam.z; cam.y -= (p[1] - prev[1]) / cam.z; }
  else if (ptrs.size === 2 && pinch) {
    const [a, b] = [...ptrs.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]), mx2 = (a[0] + b[0]) / 2, my2 = (a[1] + b[1]) / 2;
    cam.z = clampZ(pinch.z * d / pinch.d);
    cam.x = pinch.mid[0] - (mx2 - W / 2) / cam.z; cam.y = pinch.mid[1] - (my2 - H / 2) / cam.z;
  }
  dirty = true;
});
function endPtr(e) {
  const p = ptrs.get(e.pointerId);
  ptrs.delete(e.pointerId);
  if (ptrs.size < 2) pinch = null;
  if (!ptrs.size) stage.classList.remove('drag');
  if (moved || !p) return;
  const hitPin = pins.find((q) => p[0] >= q.x0 && p[0] <= q.x1 && p[1] >= q.y0 && p[1] <= q.y1);
  if (hitPin) return goTo(hitPin.n);
  const hs = hitWord(p[0], p[1]);
  if (hs?.it.w.seat) { location.href = `/?gold=1&lang=${S.lang}`; return; }
  if (e.pointerType !== 'mouse') { const h = hitWord(p[0], p[1]); if (h && hoverN !== h.it.w.number) showCard(h); else hideCard(); }
}
cv.addEventListener('pointerup', endPtr);
cv.addEventListener('pointercancel', endPtr);
cv.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse') hideCard(); });
cv.addEventListener('wheel', (e) => {
  e.preventDefault(); userMoved(); hideCard();
  const [x, y] = local(e);
  zoomAt(x, y, Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : e.deltaMode ? 0.05 : 0.0018)));
}, { passive: false });
cv.addEventListener('dblclick', (e) => { userMoved(); const [x, y] = local(e); const [wx, wy] = toWorld(x, y); flyTo({ x: wx, y: wy }, clampZ(cam.z * 2.2), 350); });
addEventListener('keydown', (e) => {
  if (e.target.closest('input,select')) return;
  const step = 120 / cam.z;
  const k = { '+': () => zoomAt(W / 2, H / 2, 1.4), '=': () => zoomAt(W / 2, H / 2, 1.4), '-': () => zoomAt(W / 2, H / 2, 1 / 1.4), '0': fitAll,
    ArrowLeft: () => (cam.x -= step), ArrowRight: () => (cam.x += step), ArrowUp: () => (cam.y -= step), ArrowDown: () => (cam.y += step), Escape: hideCard }[e.key];
  if (k) { e.preventDefault(); if (e.key !== 'Escape' && e.key !== '0') userMoved(); k(); dirty = true; }
});
$('zin').onclick = () => { userMoved(); zoomAt(W / 2, H / 2, 1.6); };
$('zout').onclick = () => { userMoved(); zoomAt(W / 2, H / 2, 1 / 1.6); };
$('fit').onclick = () => { userMoved(); fitAll(); };
addEventListener('resize', resize);

// ───────── going to a word: #1234 links, the box, "my word", milestones ─────────
function note(text) {
  const n = $('note'); n.textContent = text; n.hidden = false;
  clearTimeout(note.t); note.t = setTimeout(() => (n.hidden = true), 3000);
}
function goTo(n) {
  if (!Number.isInteger(n) || n < 1 || n > S.last) return note(S.t.notFound);
  hideCard();
  if (S.live) setLive(false);
  S.target = n; S.userMoved = false;
  S.hl = { n, until: performance.now() + 6000 };
  flyTo(wordPos(n), READ_Z);
}
function fromHash() { const n = parseInt(location.hash.slice(1).replace(/[^\d]/g, ''), 10); if (n) goTo(n); }
addEventListener('hashchange', fromHash);
$('goForm').addEventListener('submit', (e) => {
  e.preventDefault();
  const digits = $('goN').value.replace(/[٠-٩]/g, (d) => d.charCodeAt(0) - 0x660).replace(/[۰-۹]/g, (d) => d.charCodeAt(0) - 0x6f0).replace(/[^\d]/g, '');
  const n = parseInt(digits, 10);
  if (location.hash === '#' + n) goTo(n); else location.hash = '#' + n;
  $('goN').blur();
});
$('mineB').onclick = () => { if (!S.mine) return; if (location.hash === '#' + S.mine.number) goTo(S.mine.number); else location.hash = '#' + S.mine.number; };
function renderMilestones() {
  const sel = $('msSel'), got = [...(S.ov?.ms || []), ...(S.ov?.open || [])].sort((a, b) => a - b), open = new Set(S.ov?.open || []);
  sel.hidden = !got.length;
  sel.innerHTML = `<option value="">🏆 ${esc(S.t.milestones)}</option>` + got.map((n) => `<option value="${n}">#${fmt(n)}${n === 1 ? ' · ' + esc(S.t.msFirst) : open.has(n) ? ' ?' : ''}</option>`).join('');
}
$('msSel').onchange = (e) => { const n = +e.target.value; e.target.value = ''; if (n) location.hash === '#' + n ? goTo(n) : (location.hash = '#' + n); };
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// ───────── light up one country ─────────
function renderCountries() {
  const opts = REGIONS.map((c) => [c, cname(c)]).sort((a, b) => a[1].localeCompare(b[1], S.lang));
  $('ccSel').innerHTML = `<option value="">🌍 ${esc(S.t.allCountries)}</option>` + opts.map(([c, n]) => `<option value="${c}">${flag(c)} ${esc(n)}</option>`).join('');
}
$('ccSel').onchange = async (e) => {
  S.cc = e.target.value;
  if (S.cc) { try { const r = await fetch(`/api/overview?cc=${S.cc}`).then((x) => x.json()); if (S.cc === r.cc) S.ov.mine = r.mine; } catch {} }
  else if (S.ov) delete S.ov.mine;
  dirty = true;
};

// ───────── live: new words appear as they are written ─────────
let pollDelay = 4000, pollTimer = 0;
function schedulePoll(ms = pollDelay) { clearTimeout(pollTimer); if (!document.hidden) pollTimer = setTimeout(async () => { await poll(); schedulePoll(); }, ms + Math.random() * 600); }
document.addEventListener('visibilitychange', () => { if (!document.hidden) { pollDelay = 4000; schedulePoll(0); } else clearTimeout(pollTimer); });
async function poll() {
  try {
    // Changes after the version this page last saw: new words anywhere (a gold word may fill an old seat)
    // and words that left the sentence. Without a version (old server) fall back to the last number.
    const q = S.version !== undefined ? `since=${S.version}` : `after=${S.last}`;
    const r = await fetch(`/api/sentence?${q}&limit=100`).then((x) => x.json());
    if (r.reset) { location.reload(); return; }   // too far behind (e.g. a laptop woke after hours)
    const ws = r.words || [], gone = r.removed || [];
    pollDelay = ws.length || gone.length ? 4000 : Math.min(pollDelay + 1500, 15000);
    if (r.version !== undefined) S.version = r.version;
    if (r.total !== undefined) S.total = r.total;   // the server's count is the only count
    if (!ws.length && !gone.length) { renderCount(); return; }
    const now = performance.now(), touched = new Set();
    for (const n of gone) {
      const ch = S.chunks.get(pageOf(n));
      if (ch?.items) { ch.words = ch.words.filter((w) => w.number !== n); touched.add(ch); }
      S.ov.gold = S.ov.gold.filter((g) => g !== n);
      if (S.ov.mine) S.ov.mine = S.ov.mine.filter((g) => g !== n);
    }
    for (const w of ws) {
      if (r.total === undefined) S.total++;
      if (w.number > S.last) S.last = w.number;
      const ch = S.chunks.get(pageOf(w.number));
      if (ch?.items && !ch.words.some((x) => x.number === w.number)) {
        ch.words.push(w); ch.words.sort((a, b) => a.number - b.number); touched.add(ch);
      }
      if (w.tier === 10 && !S.ov.gold.includes(w.number)) S.ov.gold.push(w.number);
      if (S.cc && w.country === S.cc && S.ov.mine && !S.ov.mine.includes(w.number)) S.ov.mine.push(w.number);
      if (MS.has(w.number)) S.ov.open = (S.ov.open || []).filter((m) => m !== w.number);
      flashes.set(w.number, now);
    }
    touched.forEach(layoutChunk);
    const pages = Math.max(1, Math.ceil(S.last / PAGE));
    if (pages !== S.pages) { S.pages = pages; sizeMini(); }
    renderCount();
    if (S.live) flyTo(wordPos(S.last), Math.max(cam.z, READ_Z), 700);
    dirty = true;
  } catch {}
}
function setLive(on) {
  S.live = on;
  $('liveB').setAttribute('aria-pressed', String(on));
  if (on) { if (S.reading) stopRead(); S.hl = null; flyTo(wordPos(S.last), Math.max(cam.z, READ_Z)); pollDelay = 4000; schedulePoll(0); }
}
$('liveB').onclick = () => setLive(!S.live);

// A gold word that fills an old milestone seat lands behind the newest word, so live polling can't see it:
// every 30 s the overview is checked, and a filled seat's page is fetched again.
async function refreshOverview() {
  if (document.hidden || !S.ov) return;
  try {
    const r = await fetch('/api/overview').then((x) => x.json());
    const filled = (S.ov.open || []).filter((m) => !(r.open || []).includes(m));
    Object.assign(S.ov, { gold: r.gold, ms: r.ms, open: r.open, countries: r.countries, pages: r.pages });
    for (const m of filled) { S.chunks.delete(pageOf(m)); flashes.set(m, performance.now()); }
    if (filled.length) { renderMilestones(); dirty = true; }
    renderCount();
  } catch {}
}

// ───────── read mode: the sentence plays, word by word, with the site's music ─────────
let readTimer = 0, readMusic = false;
function nearestWord() {
  const [cx, cy] = [cam.x, cam.y], col = Math.min(S.cols - 1, Math.max(0, Math.floor(cx / CW))), row = Math.min(rows() - 1, Math.max(0, Math.floor(cy / CH)));
  const ch = S.chunks.get(Math.min(S.pages - 1, row * S.cols + col));
  if (!ch?.items?.length) return Math.min(S.last, (row * S.cols + col) * PAGE + 1);
  let best = ch.items[0], bd = Infinity;
  for (const it of ch.items) { const d = Math.hypot(it.ax - cx, it.ay - cy); if (d < bd) { bd = d; best = it; } }
  return best.w.number;
}
function startRead() {
  if (S.live) setLive(false);
  S.reading = true; S.readN = BASE * cam.z >= 4 ? nearestWord() : 1;
  $('readB').setAttribute('aria-pressed', 'true'); $('readL').textContent = S.t.stop;
  if (!audio.on) { startMusic(); readMusic = true; }
  cam.z = Math.max(cam.z, READ_Z * 0.9);
  clearInterval(readTimer);
  readTimer = setInterval(() => {
    const p = pageOf(S.readN + 1), ch = S.chunks.get(p);
    if (!ch?.items) { if (!inflight.has(p)) loadPage(p); return; }   // wait for the next page
    const next = ch.items.find((it) => it.w.number > S.readN);
    if (next) S.readN = next.w.number;
    else if ((p + 1) * PAGE < S.last) S.readN = (p + 1) * PAGE;      // jump to the next page
    else return;                                                     // the end: wait for new words
    const nextP = pageOf(S.readN) + 1;
    if (nextP < S.pages && !S.chunks.has(nextP) && !inflight.has(nextP) && (S.readN % PAGE) > PAGE - 60) loadPage(nextP);
    dirty = true;
  }, 420);
  dirty = true;
}
function stopRead() {
  S.reading = false; clearInterval(readTimer);
  $('readB').setAttribute('aria-pressed', 'false'); $('readL').textContent = S.t.read;
  if (readMusic) { stopMusic(); readMusic = false; }
}
$('readB').onclick = () => (S.reading ? stopRead() : startRead());

// ───────── poster: the whole sentence as one picture ─────────
async function savePoster() {
  const Wp = 2400, Hp = 3000, c = document.createElement('canvas'); c.width = Wp; c.height = Hp;
  const x = c.getContext('2d');
  x.fillStyle = DARK; x.fillRect(0, 0, Wp, Hp);
  x.textAlign = 'center'; x.textBaseline = 'middle';
  try { x.letterSpacing = '14px'; } catch {}
  x.font = "700 52px 'Space Grotesk',monospace"; x.fillStyle = '#B9B1A3'; x.fillText('THE INTERNET SENTENCE', Wp / 2 + 30, 170);
  try { x.letterSpacing = '0px'; } catch {}
  x.fillStyle = RED; x.beginPath(); x.arc(Wp / 2 - 560, 170, 18, 0, 7); x.fill();
  x.direction = RTL.includes(S.lang) ? 'rtl' : 'ltr';
  x.fillStyle = '#F1EADB'; x.font = `700 84px ${FONT}`;
  const line = S.t.posterLine.replace('{n}', fmt(S.total)).replace('{c}', fmt(S.ov?.countries || 0));
  const parts = line.split(' — ');
  x.fillText(parts[0], Wp / 2, 320, 2200);
  if (parts[1]) { x.font = `500 56px ${FONT}`; x.fillStyle = '#D9D1C2'; x.fillText(parts[1], Wp / 2, 420, 2200); }
  // the wall of pages
  const area = { x: 150, y: 540, w: 2100, h: 2000 }, k = Math.min(area.w / worldW(), area.h / worldH());
  const ox = area.x + (area.w - worldW() * k) / 2, oy = area.y + (area.h - worldH() * k) / 2;
  for (let p = 0; p < S.pages; p++) {
    const pp = pagePos(p), px = ox + pp.x * k, py = oy + pp.y * k, pw = OW * k, ph = OH * k, count = Math.min(PAGE, S.last - p * PAGE);
    x.fillStyle = GOLD; x.fillRect(px + Math.max(2, 14 * k), py + Math.max(2, 14 * k), pw, ph);
    x.fillStyle = '#F1EADB'; x.fillRect(px, py, pw, ph);
    const lines = pw < 60 ? 10 : 36, full = Math.ceil((count / PAGE) * lines), step = (PH * k) / lines;
    x.fillStyle = 'rgba(22,20,15,.3)';
    for (let i = 0; i < full; i++) x.fillRect(px + PAD * k, py + PAD * k + i * step, PW * k * (i === full - 1 ? (((count / PAGE) * lines) % 1 || 1) : 0.9), Math.max(1, step * 0.42));
  }
  for (const n of S.ov?.gold || []) { const pos = wordPos(n); x.fillStyle = GOLD; x.beginPath(); x.arc(ox + pos.x * k, oy + pos.y * k, Math.max(4, 10 * k), 0, 7); x.fill(); }
  // invitation
  x.direction = RTL.includes(S.lang) ? 'rtl' : 'ltr'; x.font = `700 72px ${FONT}`;
  const cta = S.t.imgCta, tw = Math.min(2000, x.measureText(cta).width + 140);
  x.fillStyle = RED; x.fillRect(Wp / 2 - tw / 2 + 16, 2660 + 16, tw, 150);
  x.fillStyle = GOLD; x.fillRect(Wp / 2 - tw / 2, 2660, tw, 150);
  x.fillStyle = DARK; x.fillText(cta, Wp / 2, 2738, 1900);
  x.direction = 'ltr'; x.font = "700 48px 'Space Grotesk',monospace"; x.fillStyle = '#F1EADB';
  x.fillText(location.host, Wp / 2, 2910);
  const blob = await new Promise((ok) => c.toBlob(ok, 'image/png'));
  if (!blob) return;
  const name = `the-internet-sentence-${S.total}-words.png`, file = new File([blob], name, { type: 'image/png' });
  try { if (navigator.canShare?.({ files: [file] })) { await navigator.share({ files: [file], text: `${S.t.imgCta} ${location.origin}` }); return; } } catch { return; }
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}
$('posterB').onclick = savePoster;

// ───────── the loop ─────────
function frame(now) {
  stepAnim(now);
  if (S.reading && S.readN) {                    // the camera glides with the reader
    const pos = wordPos(S.readN);
    cam.x += (pos.x - cam.x) * 0.08; cam.y += (pos.y - cam.y) * 0.08; dirty = true;
  }
  const glowing = (S.hl && now < S.hl.until) || [...flashes.values()].some((t) => now - t < 2500);
  if (dirty || glowing) { dirty = false; draw(now); }
  if (flashes.size > 200) for (const [n, t] of flashes) if (now - t > 3000) flashes.delete(n);
  requestAnimationFrame(frame);
}
function renderCount() {
  $('count').textContent = S.t.posterLine.replace('{n}', fmt(S.total)).replace('{c}', fmt(S.ov?.countries || 0)).split(' — ')[0];
}

// ───────── start ─────────
async function start() {
  ensureFlags();
  setLang(pickLang());
  readColors();
  try { S.mine = JSON.parse(store.get('mine') || 'null'); } catch {}
  if (S.mine?.number) {   // forget a remembered word that is no longer in the sentence (removed or refunded)
    try {
      const r = await fetch(`/api/chunk/${Math.floor((S.mine.number - 1) / PAGE)}`);
      if (r.ok) { const { words = [] } = await r.json(); if (!words.some((w) => w.number === S.mine.number && w.word === S.mine.word)) { S.mine = null; store.set('mine', ''); } }
    } catch {}
  }
  $('mineB').hidden = !S.mine?.number;
  renderCountries();
  resize();
  try { await Promise.all(["500 28px 'Space Grotesk'", "700 28px 'Space Grotesk'", "700 12px 'Space Grotesk'"].map((f) => document.fonts.load(f))); } catch {}
  try { S.ov = await fetch('/api/overview').then((x) => x.json()); } catch { S.ov = null; }
  if (!S.ov) { $('loading').textContent = '…'; return; }
  S.last = S.ov.last; S.total = S.ov.total; S.version = S.ov.version;
  S.pages = Math.max(1, Math.ceil(S.last / PAGE));
  S.cols = Math.max(1, Math.round(Math.sqrt(S.pages * (W / Math.max(H, 1)) * (CH / CW))));   // the wall has the screen's shape
  $('loading').remove();
  sizeMini(); renderMilestones(); renderCount();
  cam.z = fitZ(); cam.x = worldW() / 2; cam.y = worldH() / 2;
  if (location.hash.length > 1) fromHash();
  else if (S.pages === 1) flyTo(wordPos(Math.max(1, S.last)), READ_Z * 0.8, 900);   // a young sentence: start close enough to read
  const coarse = matchMedia('(pointer: coarse)').matches;
  $('hint').textContent = coarse ? S.t.hintTouch : S.t.hintMouse;
  setTimeout(() => $('hint').classList.add('gone'), 6000);
  // fonts for other scripts arrive later and change word widths: lay the loaded pages out again
  document.fonts.addEventListener?.('loadingdone', () => { S.chunks.forEach((ch) => ch.items && layoutChunk(ch)); dirty = true; });
  new MutationObserver(readColors).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  schedulePoll();
  setInterval(refreshOverview, 30000);
  requestAnimationFrame(frame);
}
start();

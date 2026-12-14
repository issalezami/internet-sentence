// Builds the legal pages (terms, privacy, refund) in every language from legal/i18n/*.json.
// English → public/terms.html …   Other languages → public/<lang>/terms.html …
// Run: node scripts/build-legal.mjs   (it also checks every translation matches the English structure)
import { readFileSync, writeFileSync, mkdirSync, readdirSync } from 'node:fs';

const ORDER = ['en', 'ar', 'es', 'fr', 'pt', 'de', 'it', 'ru', 'uk', 'pl', 'nl', 'tr', 'fa', 'ur', 'hi', 'bn', 'id', 'ms', 'fil', 'vi', 'th', 'zh', 'ja', 'ko', 'sw'];
const RTL = new Set(['ar', 'fa', 'ur']);
const PAGES = ['terms', 'privacy', 'refund'];
const EMAIL = 'contact@theinternetsentence.xyz';
const MAIL = `<span class="email"><a href="mailto:${EMAIL}">${EMAIL}</a></span>`;
// The pricing page (public/pricing.html) is English only; its footer link is translated.
const PRICING = { en: 'Pricing', ar: 'الأسعار', es: 'Precios', fr: 'Tarifs', pt: 'Preços', de: 'Preise', it: 'Prezzi', ru: 'Цены', uk: 'Ціни', pl: 'Cennik', nl: 'Prijzen', tr: 'Fiyatlandırma', fa: 'قیمت‌ها', ur: 'قیمتیں', hi: 'मूल्य', bn: 'মূল্য', id: 'Harga', ms: 'Harga', fil: 'Presyo', vi: 'Bảng giá', th: 'ราคา', zh: '价格', ja: '料金', ko: '가격', sw: 'Bei' };
const FONTS = 'https://fonts.googleapis.com/css2?family=Noto+Sans:wght@400;700&family=Noto+Sans+SC:wght@400;700&family=Noto+Sans+JP:wght@400;700&family=Noto+Sans+KR:wght@400;700&family=Noto+Sans+Devanagari:wght@400;700&family=Noto+Sans+Bengali:wght@400;700&family=Noto+Sans+Thai:wght@400;700&display=swap';

const load = (l) => JSON.parse(readFileSync(`legal/i18n/${l}.json`, 'utf8'));
const en = load('en');
const available = new Set(readdirSync('legal/i18n').map((f) => f.replace('.json', '')));
const langs = ORDER.filter((l) => available.has(l));

const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const kind = (s) => (s.startsWith('## ') ? 'h' : s.startsWith('- ') ? 'li' : s.startsWith('> ') ? 'box' : 'p');
const links = (s) => [...s.matchAll(/\]\(([^)]+)\)/g)].map((m) => m[1]).join(' ');
const SITE = 'https://theinternetsentence.xyz';
const pageHref = (lang, page) => (lang === 'en' ? `/${page}` : `/${lang}/${page}`);
const absHref = (lang, page) => SITE + pageHref(lang, page);
const nativeName = (l) => {
  const n = new Intl.DisplayNames([l], { type: 'language' }).of(l);
  return n.charAt(0).toLocaleUpperCase(l) + n.slice(1);
};

// ── check every translation has the same shape as English ──
const problems = [];
for (const l of langs) {
  if (l === 'en') continue;
  const t = load(l);
  for (const k of Object.keys(en.ui)) if (!t.ui?.[k]) problems.push(`${l}: ui.${k} missing`);
  if (kind(t.mor ?? '') !== 'box' || !t.mor.includes('Creem')) problems.push(`${l}: mor`);
  for (const p of PAGES) {
    const a = en[p], b = t[p] ?? [];
    if (a.length !== b.length) { problems.push(`${l}.${p}: ${b.length} blocks, English has ${a.length}`); continue; }
    a.forEach((s, i) => {
      if (kind(s) !== kind(b[i])) problems.push(`${l}.${p}[${i}]: block type differs`);
      if (links(s) !== links(b[i])) problems.push(`${l}.${p}[${i}]: links differ`);
      if (s.includes('{email}') !== b[i].includes('{email}')) problems.push(`${l}.${p}[${i}]: {email} missing`);
    });
  }
}
if (problems.length) { console.error(problems.join('\n')); process.exit(1); }

// ── render ──
function inline(s, lang, soon) {
  return esc(s)
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_, text, href) =>
      PAGES.includes(href) ? `<a href="${pageHref(lang, href)}">${text}</a>` : `<a href="${href}" rel="noopener">${text}</a>`)
    .replace(/\{email\}/g, MAIL);
}
function body(blocks, lang, soon) {
  let html = '', inList = false;
  for (const s of blocks) {
    const k = kind(s);
    if (k !== 'li' && inList) { html += '</ul>\n'; inList = false; }
    const text = inline(s.replace(/^(## |- |> )/, ''), lang, soon);
    if (k === 'h') html += `<h2>${text}</h2>\n`;
    else if (k === 'box') html += `<div class="box"><p>${text}</p></div>\n`;
    else if (k === 'li') { if (!inList) { html += '<ul>\n'; inList = true; } html += `<li>${text}</li>\n`; }
    else html += `<p>${text}</p>\n`;
  }
  return html + (inList ? '</ul>\n' : '');
}

let count = 0;
for (const lang of langs) {
  const t = load(lang), ui = t.ui;
  const dir = RTL.has(lang) ? 'rtl' : 'ltr';
  if (lang !== 'en') mkdirSync(`public/${lang}`, { recursive: true });
  for (const page of PAGES) {
    const blocks = page === 'privacy' ? t[page] : [t.mor, ...t[page]];
    const options = langs.map((l) => `<option value="${pageHref(l, page)}"${l === lang ? ' selected' : ''}>${esc(nativeName(l))}</option>`).join('');
    const alternates = `<link rel="canonical" href="${absHref(lang, page)}">\n` + langs.map((l) => `<link rel="alternate" hreflang="${l}" href="${absHref(l, page)}">`).join('\n') + `\n<link rel="alternate" hreflang="x-default" href="${absHref('en', page)}">`;
    const html = `<!doctype html>
<html lang="${lang}" dir="${dir}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(ui[page])} — The Internet Sentence</title>
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
${alternates}
<link rel="stylesheet" href="${FONTS}">
<script>try{var t=localStorage.getItem('theme');t={light:'paper',dark:'night',ocean:'night',forest:'night',desert:'paper',rose:'paper'}[t]||t;if(!/^(night|paper)$/.test(t||''))t=matchMedia('(prefers-color-scheme: light)').matches?'paper':'night';document.documentElement.dataset.theme=t}catch(e){}</script>
<link rel="preload" href="/fonts/space-grotesk-latin-wght-normal.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="/fonts.css">
<link rel="stylesheet" href="/themes.css">
<link rel="stylesheet" href="/legal.css">
</head>
<body>
<header><div class="bar"><a class="brand" href="${lang === 'en' ? '/' : `/${lang}/`}" dir="ltr"><span class="logo" aria-hidden="true">Aa</span>THE INTERNET SENTENCE</a>
<label class="lang"><span class="sr">Language</span><select onchange="location.href=this.value">${options}</select></label></div></header>
<main>
<p><a href="${lang === 'en' ? '/' : `/${lang}/`}">${esc(ui.back)}</a></p>
<h1>${esc(ui[page])}</h1>
<p class="date">${esc(ui.updated)}</p>
${lang === 'en' ? '' : `<p class="note">${esc(ui.prevail)}</p>\n`}${body(blocks, lang, ui.soon)}</main>
<footer><div class="bar"><span>${esc(ui.footer)} ${MAIL}</span>
<nav aria-label="Legal">${PAGES.map((p) => `<a href="${pageHref(lang, p)}">${esc(ui[p])}</a>`).join('')}<a href="/pricing">${esc(PRICING[lang] || PRICING.en)}</a></nav></div><p class="credit" dir="ltr">Flag emoji on some devices: <a href="https://github.com/twitter/twemoji" rel="noopener">Twemoji</a>, <a href="https://creativecommons.org/licenses/by/4.0/" rel="noopener">CC BY 4.0</a></p></footer>
<script src="/legal.js" defer></script>
</body>
</html>
`;
    writeFileSync(lang === 'en' ? `public/${page}.html` : `public/${lang}/${page}.html`, html);
    count++;
  }
}
// Footer labels for the main page, so its links read in the visitor's language.
const nav = Object.fromEntries(langs.map((l) => [l, ({ ...(({ terms, privacy, refund }) => ({ terms, privacy, refund }))(load(l).ui), pricing: PRICING[l] || PRICING.en })]));
writeFileSync('public/legal-nav.js', `// generated by scripts/build-legal.mjs\nexport const LEGAL_NAV = ${JSON.stringify(nav)};\n`);
console.log(`built ${count} pages in ${langs.length} languages`);

// Writes the home page in every language: public/index.html (English, at /) and public/<lang>/index.html.
// Run: node scripts/build-home.mjs   (then node scripts/build-sitemap.mjs)
//
// The page fills its text with JavaScript, so without this a search engine that doesn't run scripts saw an
// empty page with an English title. Each file now carries, already in the HTML:
//   - its title, description and preview card (Open Graph / X) in its own language,
//   - the visible text (heading, intro, "why", labels) the script would put there,
//   - canonical + hreflang links to the 24 other languages, and the site's name for Google (JSON-LD).
// The script still runs as before and replaces the same text, so visitors see no difference.
// Safe to run again: it only rewrites the marked head block and the contents of text-only elements.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { TR, RTL, uiTexts } from '../public/i18n.js';

const SITE = 'https://theinternetsentence.xyz';
const NAME = 'The Internet Sentence';
const LANGS = Object.keys(TR);
const CASELESS = ['ar', 'fa', 'ur', 'hi', 'bn', 'th', 'zh', 'ja', 'ko'];   // scripts with no capital letters
const LOCALE = { en: 'en_US', ar: 'ar_AR', es: 'es_ES', fr: 'fr_FR', pt: 'pt_BR', de: 'de_DE', it: 'it_IT', ru: 'ru_RU', uk: 'uk_UA',
  pl: 'pl_PL', nl: 'nl_NL', tr: 'tr_TR', fa: 'fa_IR', ur: 'ur_PK', hi: 'hi_IN', bn: 'bn_IN', id: 'id_ID', ms: 'ms_MY', fil: 'tl_PH',
  vi: 'vi_VN', th: 'th_TH', zh: 'zh_CN', ja: 'ja_JP', ko: 'ko_KR', sw: 'sw_KE' };

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const url = (lang) => (lang === 'en' ? `${SITE}/` : `${SITE}/${lang}/`);

export function seoFor(lang) {
  const t = uiTexts(lang);
  // "The whole world is writing one sentence — {total} words so far…" → the part before the dash, in normal case.
  const headline = t.shareText.split(/\s*—\s*|——/)[0].trim();
  // The brand is stored in capitals for the logo; caseless scripts can use it as is, the others use the English name.
  const brand = CASELESS.includes(lang) ? t.brand : NAME;
  return { t, headline, brand, title: `${headline} — ${brand}`, desc: t.sub };
}

function head(lang) {
  const { headline, brand, title, desc } = seoFor(lang);
  const alts = LANGS.map((l) => `<link rel="alternate" hreflang="${l}" href="${url(l)}">`).join('\n');
  const ld = {
    '@context': 'https://schema.org',
    '@graph': [
      { '@type': 'WebSite', '@id': `${SITE}/#website`, url: `${SITE}/`, name: NAME,
        alternateName: [...new Set([brand, 'theinternetsentence.xyz'].filter((n) => n !== NAME))], inLanguage: LANGS },
      { '@type': 'WebPage', '@id': `${url(lang)}#page`, url: url(lang), name: title, description: desc,
        inLanguage: lang, isPartOf: { '@id': `${SITE}/#website` }, primaryImageOfPage: `${SITE}/og.png` },
    ],
  };
  return `<!-- seo: written by scripts/build-home.mjs -->
<title>${esc(title)}</title>
<meta name="description" content="${esc(desc)}">
<link rel="canonical" href="${url(lang)}">
${alts}
<link rel="alternate" hreflang="x-default" href="${url('en')}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="${NAME}">
<meta property="og:locale" content="${LOCALE[lang] || 'en_US'}">
<meta property="og:title" content="${esc(headline)}">
<meta property="og:description" content="${esc(desc)}">
<meta property="og:url" content="${url(lang)}">
<meta property="og:image" content="${SITE}/og.png">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="${esc(headline)}">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${esc(headline)}">
<meta name="twitter:description" content="${esc(desc)}">
<meta name="twitter:image" content="${SITE}/og.png">
<meta name="twitter:image:alt" content="${esc(headline)}">
<script type="application/ld+json">${JSON.stringify(ld).replace(/</g, '\\u003c')}</script>
<!-- /seo -->`;
}

export function homePage(template, lang) {
  const { t } = seoFor(lang);
  const dir = RTL.includes(lang) ? 'rtl' : 'ltr';
  let h = template
    .replace(/<!-- seo:[\s\S]*?<!-- \/seo -->/, head(lang))
    .replace(/<html\b[^>]*>/, `<html lang="${lang}">`)
    .replace(/<div id="root"[^>]*>/, `<div id="root" dir="${dir}">`)
    // text-only elements the script fills from data-t
    .replace(/(<(\w+)\b[^>]*\bdata-t="(\w+)"[^>]*>)[^<]*(<\/\2>)/g, (all, open, tag, key, close) => (typeof t[key] === 'string' ? open + esc(t[key]) + close : all))
    .replace(/(<span id="h1a"[^>]*>)[^<]*(<\/span>)/, `$1${esc(t.h1a)}$2`)
    .replace(/(<span id="h1b"[^>]*>)[^<]*(<\/span>)/, `$1${esc(t.h1b)}$2`);
  return h;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const template = readFileSync('public/index.html', 'utf8');
  if (!template.includes('<!-- /seo -->')) throw new Error('public/index.html has no <!-- seo --> block');
  for (const lang of LANGS) {
    const html = homePage(template, lang);
    if (lang === 'en') writeFileSync('public/index.html', html);
    else { mkdirSync(`public/${lang}`, { recursive: true }); writeFileSync(`public/${lang}/index.html`, html); }
  }
  console.log(`home: ${LANGS.length} languages`);
}

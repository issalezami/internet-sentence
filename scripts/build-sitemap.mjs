// Writes public/sitemap.xml and public/robots.txt. Run: node scripts/build-sitemap.mjs
// Legal pages exist in 25 languages; each URL lists its translations (hreflang) so search engines show the right one.
import { writeFileSync } from 'node:fs';

const SITE = 'https://theinternetsentence.xyz';
const LANGS = ['en', 'ar', 'es', 'fr', 'pt', 'de', 'it', 'ru', 'uk', 'pl', 'nl', 'tr', 'fa', 'ur', 'hi', 'bn', 'id', 'ms', 'fil', 'vi', 'th', 'zh', 'ja', 'ko', 'sw'];
const LEGAL = ['terms', 'privacy', 'refund'];
const today = new Date().toISOString().slice(0, 10);
const href = (lang, page) => `${SITE}${lang === 'en' ? '' : '/' + lang}/${page}`;

const urls = [
  { loc: `${SITE}/`, freq: 'hourly', pri: '1.0' },
  { loc: `${SITE}/sentence`, freq: 'hourly', pri: '0.9' },
  { loc: `${SITE}/pricing`, freq: 'monthly', pri: '0.6' },
];
for (const page of LEGAL) for (const lang of LANGS) urls.push({ loc: href(lang, page), freq: 'monthly', pri: '0.3', page });

const alt = (page) => LANGS.map((l) => `    <xhtml:link rel="alternate" hreflang="${l}" href="${href(l, page)}"/>`).join('\n') +
  `\n    <xhtml:link rel="alternate" hreflang="x-default" href="${href('en', page)}"/>`;
const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">
${urls.map((u) => `  <url>
    <loc>${u.loc}</loc>
    <lastmod>${today}</lastmod>
    <changefreq>${u.freq}</changefreq>
    <priority>${u.pri}</priority>${u.page ? '\n' + alt(u.page) : ''}
  </url>`).join('\n')}
</urlset>
`;
writeFileSync('public/sitemap.xml', xml);
writeFileSync('public/robots.txt', `User-agent: *\nAllow: /\nDisallow: /api/\nDisallow: /admin\n\nSitemap: ${SITE}/sitemap.xml\n`);
console.log(`sitemap: ${urls.length} URLs`);

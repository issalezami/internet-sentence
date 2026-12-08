// /transparency — totals, the 50/45/5 split and every donation with its receipt.
import { giveText, CAUSE_ICON } from './giving-i18n.js';
import { LEGAL_NAV } from './legal-nav.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const money = (cents) => '$' + ((cents || 0) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const RTL = ['ar', 'fa', 'ur'];

function pickLang() {
  const q = new URLSearchParams(location.search).get('lang');
  let saved = null;
  try { saved = localStorage.getItem('lang'); } catch {}
  for (const l of [q, saved]) if (l && LEGAL_NAV[l]) return l;
  return 'en';
}

const lang = pickLang();
const g = giveText(lang);
document.documentElement.lang = lang;
document.documentElement.dir = RTL.includes(lang) ? 'rtl' : 'ltr';
document.title = `${g.tTitle} — The Internet Sentence`;
$('home').href = $('back').href = `/?lang=${lang}`;
$('back').textContent = g.tBack;
$('title').textContent = g.tTitle;
$('intro').textContent = g.tIntro;
$('lGross').textContent = g.tGross;
$('lNet').textContent = g.tNet;
$('lPledged').textContent = g.tPledged;
$('lDonated').textContent = g.gDonated;
$("split").textContent = `\u206650%\u2069 ${g.gCharity} · \u206645%\u2069 ${g.gOps} · \u20665%\u2069 ${g.gFounder}`;
$('estimate').textContent = g.tEstimate;
$('none').textContent = g.tNone;
$('cols').innerHTML = g.tCols.split('|').map((c) => `<th scope="col">${esc(c)}</th>`).join('');
const nav = LEGAL_NAV[lang] || LEGAL_NAV.en;
$('legal').innerHTML = ['terms', 'privacy', 'refund']
  .map((p) => `<a href="${lang === 'en' ? '' : '/' + lang}/${p}">${esc(nav[p])}</a>`).join('');

fetch('/api/giving').then((r) => r.json()).then((d) => {
  $('gross').textContent = money(d.grossCents);
  $('net').textContent = money(d.netCentsEstimate);
  $('pledged').textContent = money(d.causesShareCents);
  $('donated').textContent = money(d.donatedCents);
  const list = d.donations || [];
  $('none').hidden = list.length > 0;
  $('rows').innerHTML = list.map((x) => `<tr>
    <td dir="ltr">${esc(x.donated_at)}</td>
    <td>${CAUSE_ICON[x.cause] || ''} ${esc(g[x.cause] || x.cause)}</td>
    <td>${esc(x.org)}</td>
    <td dir="ltr">${money(x.amount_cents)}</td>
    <td><a href="${esc(x.receipt_url)}" target="_blank" rel="noopener">${esc(g.tReceipt)}</a></td></tr>`).join('');
}).catch(() => { $('none').hidden = false; });

// Every translation table that the pages use must cover all 25 languages, with every key.
// (EXTRA is allowed to be partial: it falls back to English by design.)
import * as I from '../public/i18n.js';

const LANGS = 'en ar es fr pt de it ru uk pl nl tr fa ur hi bn id ms fil vi th zh ja ko sw'.split(' ');
const tables = [
  ['TR', 'KEYS'], ['FREE_T', 'FREE_KEYS'], ['MORE_T', 'MORE_KEYS'], ['SENT_T', 'SENT_KEYS'], ['SEAT_T', 'SEAT_KEYS'],
  ['GIFT_T', 'GIFT_KEYS'], ['ORDER_T', 'ORDER_KEYS'], ['TYPE_T', 'TYPE_KEYS'],
  ['BOT_BLOCKED'], ['NAME_LABEL'], ['BAD_HANDLE'], ['ONLINE_LABEL'], ['ANON_LABEL'], ['HOVER_GOLD'],
];
const problems = [];
for (const [name, keysName] of tables) {
  const table = I[name];
  if (!table) { problems.push(`${name}: missing`); continue; }
  const keys = keysName ? I[keysName] : null;
  for (const lang of LANGS) {
    const v = table[lang];
    if (v === undefined || v === null || v === '') { problems.push(`${name}.${lang}: missing`); continue; }
    if (keys && Array.isArray(v)) {
      if (v.length < keys.length) problems.push(`${name}.${lang}: ${v.length}/${keys.length} strings`);
      v.forEach((s, i) => { if (typeof s !== 'string' || !s.trim()) problems.push(`${name}.${lang}[${keys[i]}]: empty`); });
    }
  }
}
if (problems.length) { console.error(problems.join('\n')); process.exit(1); }
console.log(`translations ok: ${tables.length} tables × ${LANGS.length} languages`);

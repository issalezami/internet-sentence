// Prices, limits, countries and languages: the one place these values live.

// Tier = the price in US dollars. Normal words are free (tier 0, one per device); big and gold are paid.
export const TIERS: Record<number, { cents: number }> = { 5: { cents: 500 }, 10: { cents: 1000 } };
export const FREE_TIER = 0;
export const FREE_PER_IP_PER_DAY = 10; // shared networks (homes, offices, mobile carriers) get a little room
export const DEVICE_COOKIE = 'is_dev';
export const MAX_ORDERS_PER_10_MIN = 20;
export const REGIONS = new Set(
  'AD AE AF AG AI AL AM AO AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BW BY BZ CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GT GU GW GY HK HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG US UY UZ VA VC VE VG VI VN VU WF WS XK YE YT ZA ZM ZW'.split(' ')
);
export const UNKNOWN_COUNTRY = 'XX'; // the visitor's country could not be told from their connection
/** The visitor's country, from Cloudflare's view of their connection. The browser never chooses it. */
export function visitorCountry(req: Request): string {
  const cc = ((req as Request & { cf?: { country?: string } }).cf?.country ?? '').toUpperCase();
  return REGIONS.has(cc) ? cc : UNKNOWN_COUNTRY;
}
export const LANGS = new Set('en ar es fr pt de it ru uk pl nl tr fa ur hi bn id ms fil vi th zh ja ko sw'.split(' '));
export const WORD_COLS = 'number, word, tier, handle, country';

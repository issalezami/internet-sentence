// What a word and a name may be (length, characters, offensive words, links).
import { isOffensive } from './wordfilter';
import { isOffensiveName } from './wordfilter';
import { FREE_TIER, LANGS, REGIONS, TIERS, UNKNOWN_COUNTRY } from './config';
import { HttpError } from './http';

// ───────────── word rules ─────────────
export const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
export const visibleLength = (s: string) => [...segmenter.segment(s)].length;

/**
 * Content policy for one word. Runs before any checkout opens and before a free word is saved.
 * Blocks links and @mentions (no advertising) and offensive words in every supported language
 * (worker/wordfilter.ts; lists built by scripts/build_blocklist.py).
 */
export function isWordAllowed(word: string): boolean {
  const lower = word.toLocaleLowerCase();
  if (/https?:|www\.|\.(com|net|org|io|xyz|me|ly)\b|@/.test(lower)) return false;
  return !isOffensive(word);
}

export type WordInput = { word: string; tier: number; handle: string | null; country: string; lang: string };

export function parseWordInput(raw: unknown, allowFree = false): WordInput {
  if (!raw || typeof raw !== 'object') throw new HttpError(400, 'bad_request');
  const r = raw as Record<string, unknown>;
  const word = typeof r.word === 'string' ? r.word.normalize('NFC').trim() : '';
  if (!word) throw new HttpError(400, 'word_required');
  if (/\s/u.test(word)) throw new HttpError(400, 'one_word_only');
  if (visibleLength(word) > 20) throw new HttpError(400, 'word_too_long');
  if (/[\p{Cc}\p{Cf}]/u.test(word.replace(/‍/g, ''))) throw new HttpError(400, 'invalid_characters');
  if (!isWordAllowed(word)) throw new HttpError(400, 'word_not_allowed');
  const tier = Number(r.tier);
  if (!(TIERS[tier] || (allowFree && tier === FREE_TIER))) throw new HttpError(400, 'bad_tier');
  const country = typeof r.country === 'string' ? r.country.toUpperCase() : '';
  if (!REGIONS.has(country) && country !== UNKNOWN_COUNTRY) throw new HttpError(400, 'bad_country');
  const lang = typeof r.lang === 'string' && LANGS.has(r.lang) ? r.lang : 'en';
  let handle: string | null = null;
  if (typeof r.handle === 'string' && r.handle.trim()) {
    handle = r.handle.trim().replace(/^@+/, '');
    // Any script's letters, digits, _ and . (Instagram/TikTok style), up to 24; never a link.
    if (!/^[\p{L}\p{N}_](?:[\p{L}\p{N}_]|\.(?!\.)){0,22}[\p{L}\p{N}_]?$/u.test(handle) || handle.endsWith('.')) throw new HttpError(400, 'bad_handle');
    if (isOffensiveName(handle)) throw new HttpError(400, 'bad_handle');
  }
  return { word, tier, handle, country, lang };
}

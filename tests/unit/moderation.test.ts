import { describe, it, expect } from 'vitest';
import { parseWordInput } from '../../worker/moderation';

const base = { tier: 0, country: 'OM' };
describe('word rules', () => {
  it('stores words in NFC form', () => {
    expect(parseWordInput({ ...base, word: 'Café' }).word).toBe('Café');
  });
  it('counts letters as people see them (graphemes), not code units', () => {
    expect(() => parseWordInput({ ...base, word: '👨‍👩‍👧‍👦'.repeat(20) })).not.toThrow();
    expect(() => parseWordInput({ ...base, word: '👨‍👩‍👧‍👦'.repeat(21) })).toThrow('word_too_long');
  });
  it('refuses more than one word instead of joining them silently', () => {
    expect(() => parseWordInput({ ...base, word: 'two words' })).toThrow('one_word_only');
  });
  it('refuses links and mentions', () => {
    expect(() => parseWordInput({ ...base, word: 'site.com' })).toThrow('word_not_allowed');
    expect(() => parseWordInput({ ...base, word: '@me' })).toThrow('word_not_allowed');
  });
  it('accepts only normal (free) and gold (gift) words: big words are no longer made', () => {
    expect(parseWordInput({ ...base, tier: 0, word: 'hi' }).tier).toBe(0);
    expect(parseWordInput({ ...base, tier: 10, word: 'hi' }).tier).toBe(10);
    expect(() => parseWordInput({ ...base, tier: 5, word: 'hi' })).toThrow('bad_tier');
    expect(() => parseWordInput({ ...base, tier: 2, word: 'hi' })).toThrow('bad_tier');
  });
});

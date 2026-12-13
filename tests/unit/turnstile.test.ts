import { describe, it, expect } from 'vitest';
import { siteverifyProblems } from '../../worker/turnstile';

const ok = { success: true, hostname: 'theinternetsentence.xyz', action: 'add_word' };
describe('Turnstile answer check', () => {
  it('accepts a success for our host and action', () => {
    expect(siteverifyProblems(ok, ['theinternetsentence.xyz'], 'add_word')).toBeNull();
  });
  it('refuses a token made on another site', () => {
    expect(siteverifyProblems({ ...ok, hostname: 'evil.example' }, ['theinternetsentence.xyz'], 'add_word')).toEqual(['bad-hostname']);
  });
  it('refuses a token made for another action', () => {
    expect(siteverifyProblems({ ...ok, action: 'login' }, ['theinternetsentence.xyz'], 'add_word')).toEqual(['bad-action']);
  });
  it('passes Cloudflare error codes through', () => {
    expect(siteverifyProblems({ success: false, 'error-codes': ['timeout-or-duplicate'] }, [], 'add_word')).toEqual(['timeout-or-duplicate']);
  });
});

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

describe('without a Turnstile secret', () => {
  it('free words are refused (503), so a lost secret cannot open the door to bots', async () => {
    const { requireHuman } = await import('../../worker/turnstile');
    await expect(requireHuman({} as any, 'token', '203.0.113.1')).rejects.toMatchObject({ status: 503, message: 'bot_check_unavailable' });
  });
  it('local development and tests may skip it only when TURNSTILE_OPTIONAL=1 says so', async () => {
    const { requireHuman } = await import('../../worker/turnstile');
    await expect(requireHuman({ TURNSTILE_OPTIONAL: '1' } as any, undefined, '127.0.0.1')).resolves.toBeUndefined();
  });
});

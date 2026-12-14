// Baseline: what the site does today. These must stay green through the refactor.
import { describe, it, expect, beforeEach } from 'vitest';
import { api, browser, json, resetSentence, seedWords, sql } from './helpers';

describe('fresh environment', () => {
  it('serves the sentence and stats', async () => {
    const s = await json(api.get('/api/sentence'));
    expect(Array.isArray(s.words)).toBe(true);
    const st = await json(api.get('/api/stats'));
    expect(typeof st.total_words).toBe('number');
  });
});

describe('free word', () => {
  beforeEach(() => resetSentence(0));

  it('gives one free word per device, and the first word is milestone #1', async () => {
    const b = await browser();
    const r = await b.post('/api/free', { word: 'hello' });
    expect(r.status).toBe(200);
    const w = await r.json<any>();
    expect(w.number).toBe(1); // milestones go to whoever reaches them first
    expect(w.country).toBe('OM');
    const again = await b.post('/api/free', { word: 'again' });
    expect(again.status).toBe(409);
  });

  it('counts the word once in stats', async () => {
    await seedWords([{ number: 1, tier: 10 }]);
    const b = await browser();
    await b.post('/api/free', { word: 'hello' });
    const st = await json(api.get('/api/stats'));
    expect(st.total_words).toBe(2);
  });
});

describe('admin', () => {
  it('refuses without the password', async () => {
    expect((await api.get('/api/admin/summary')).status).toBe(401);
  });
});

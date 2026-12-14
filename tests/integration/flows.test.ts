// Baseline flows: free words, milestone numbers, gift links, old payment addresses, share pages.
import { describe, it, expect, beforeEach } from 'vitest';
import { env } from 'cloudflare:test';
import { ADMIN, api, browser, freeWord, giftWord, json, resetSentence, seedWords, sql } from './helpers';

const setSeq = (n: number) => env.DB.prepare(`UPDATE sqlite_sequence SET seq = ?1 WHERE name = 'words'`).bind(n).run();

describe('free words', () => {
  beforeEach(() => resetSentence(0));

  it('the very first word is #1, the first milestone', async () => {
    expect((await freeWord('peace')).number).toBe(1);
  });

  it('a milestone number goes to whoever reaches it first, with no seat kept back', async () => {
    await seedWords([{ number: 98 }, { number: 99 }]);
    await setSeq(99);
    const w = await freeWord('hundred');
    expect(w.number).toBe(100);
    expect(w.tier).toBe(0);
    expect((await freeWord('next')).number).toBe(101);
  });

  it('one word per device: the same browser cannot write a second one', async () => {
    const b = await browser();
    expect((await b.post('/api/free', { word: 'first' })).status).toBe(200);
    const again = await b.post('/api/free', { word: 'second' });
    expect(again.status).toBe(409);
    expect((await again.json<any>()).error).toBe('free_used');
    const cfg = await json(b.get('/api/config'));
    expect(cfg.freeUsed).toBe(true);
  });

  it('a style sent by the page is ignored: a free word is always a normal word', async () => {
    const b = await browser();
    const r = await json(b.post('/api/free', { word: 'shiny', tier: 10 }));
    expect(r.tier).toBe(0);
    expect((await sql(`SELECT tier FROM words WHERE number = ?1`, r.number))[0].tier).toBe(0);
  });

  it('the page is not told about payments any more', async () => {
    const cfg = await json((await browser()).get('/api/config'));
    expect(cfg).not.toHaveProperty('payments');
  });
});

describe('gift links', () => {
  beforeEach(() => resetSentence(0));

  it('a gift makes one gold word on the next number, once', async () => {
    const made = await json(api.post('/api/admin/partners', { name: 'Star', slug: 'star' }, ADMIN));
    const code = made.invite.code ?? made.invite;
    const b = await browser();
    const r = await b.post('/api/invite/redeem', { code, word: 'gift' });
    expect(r.status).toBe(200);
    const w = await r.json<any>();
    expect(w.tier).toBe(10);
    expect(w.number).toBe(1);
    expect((await b.post('/api/invite/redeem', { code, word: 'again' })).status).toBe(410);
  });

  it('gift and free words share one count, in order', async () => {
    expect((await freeWord('one')).number).toBe(1);
    expect((await giftWord('two')).number).toBe(2);
    expect((await freeWord('three')).number).toBe(3);
  });
});

describe('payments are gone', () => {
  it('the checkout and webhook addresses no longer exist', async () => {
    const b = await browser();
    expect((await b.post('/api/orders', { word: 'paid', tier: 10 })).status).toBe(404);
    expect((await api.get('/api/orders/0123456789abcdef0123456789abcdef')).status).toBe(404);
    expect((await api.post('/api/creem/webhook', { eventType: 'checkout.completed' }, { 'creem-signature': '00' })).status).toBe(404);
  });

  it('removed pages (pricing, refund, terms, privacy) lead home, in the same language', async () => {
    const cases: [string, string][] = [
      ['/pricing', '/'], ['/pricing.html', '/'], ['/ar/pricing', '/ar/'],
      ['/refund', '/'], ['/refund.html', '/'], ['/fil/refund', '/fil/'],
      ['/terms', '/'], ['/terms.html', '/'], ['/ar/terms', '/ar/'], ['/privacy', '/'], ['/ja/privacy', '/ja/'],
      ['/xx/terms', '/'],
    ];
    for (const [from, to] of cases) {
      const r = await api.get(from);
      expect(r.status, from).toBe(301);
      expect(new URL(r.headers.get('location')!).pathname, from).toBe(to);
    }
  });
});

describe('pages and old links', () => {
  beforeEach(() => resetSentence(0));

  it('/w/:n shares a word and /w of a missing word goes to the sentence', async () => {
    await seedWords([{ number: 1, tier: 10, word: 'peace' }]);
    await setSeq(1);
    const ok = await api.get('/w/1');
    expect(ok.status).toBe(200);
    const body = await ok.text();
    expect(body).toContain('peace');
    // share pages must not be indexed (they redirect people to /sentence)
    expect(ok.headers.get('x-robots-tag')).toContain('noindex');
    expect(body).toContain('name="robots" content="noindex');
    const missing = await api.get('/w/99');
    expect(missing.status).toBe(302);
  });

  it('reads a page of the sentence and searches it', async () => {
    await seedWords([{ number: 1, tier: 10, word: 'peace' }, { number: 2, word: 'love' }]);
    await setSeq(2);
    const ch = await json(api.get('/api/chunk/0'));
    expect(ch.words.map((w: any) => w.word)).toEqual(['peace', 'love']);
    const s = await json(api.get('/api/search?q=love'));
    expect(JSON.stringify(s)).toContain('love');
  });
});

// Baseline flows: paid words, gift links, refunds, share pages. Kept green through the refactor.
import { describe, it, expect, beforeEach } from 'vitest';
import { env } from 'cloudflare:test';
import { ADMIN, api, browser, json, paddleEvent, resetSentence, seedWords, sql, txnEvent } from './helpers';

async function order(tier: 5 | 10, word = 'paid') {
  const b = await browser();
  const r = await b.post('/api/orders', { word, tier });
  expect(r.status).toBe(200);
  return (await r.json<any>()).orderId as string;
}
const price = (tier: number) => (tier === 10 ? 'pri_test_10' : 'pri_test_5');

describe('paid words', () => {
  beforeEach(() => resetSentence(0));

  it('a gold word takes the first open milestone seat', async () => {
    await seedWords([{ number: 2 }, { number: 3 }]);
    await env.DB.prepare(`UPDATE sqlite_sequence SET seq = 3 WHERE name = 'words'`).run();
    const id = await order(10, 'gold');
    const r = await paddleEvent(txnEvent('transaction.completed', id, 'txn_a1', price(10)));
    expect(r.status).toBe(200);
    const st = await json(api.get(`/api/orders/${id}`));
    expect(st.status).toBe('completed');
    expect(st.number).toBe(1);
  });

  it('a big word takes the next ordinary place', async () => {
    await seedWords([{ number: 1, tier: 10 }]);
    const id = await order(5);
    await paddleEvent(txnEvent('transaction.completed', id, 'txn_b1', price(5)));
    expect((await json(api.get(`/api/orders/${id}`))).number).toBe(2);
  });

  it('the same event twice makes one word', async () => {
    const id = await order(5);
    const ev = txnEvent('transaction.completed', id, 'txn_c1', price(5));
    await paddleEvent(ev); await paddleEvent(ev);
    expect((await sql(`SELECT COUNT(*) AS n FROM words WHERE order_id = ?1`, id))[0].n).toBe(1);
  });

  it('a price that does not match the tier makes no word', async () => {
    const id = await order(10);
    await paddleEvent(txnEvent('transaction.completed', id, 'txn_d1', price(5)));
    expect((await json(api.get(`/api/orders/${id}`))).status).toBe('failed');
  });

  it('rejects a bad signature', async () => {
    const r = await api.post('/api/paddle/webhook', { event_type: 'transaction.completed' }, { 'paddle-signature': 'ts=1;h1=00' });
    expect(r.status).toBe(401);
  });

  it('an approved refund hides the word and keeps it out', async () => {
    const id = await order(5);
    await paddleEvent(txnEvent('transaction.completed', id, 'txn_e1', price(5)));
    const n = (await json(api.get(`/api/orders/${id}`))).number;
    await paddleEvent({ event_id: 'evt_r1', event_type: 'adjustment.created', data: { action: 'refund', status: 'approved', transaction_id: 'txn_e1' } });
    expect((await sql(`SELECT hidden FROM words WHERE number = ?1`, n))[0].hidden).toBe(1);
    const restore = await api.post('/api/admin/hide', { number: n, hidden: false }, ADMIN);
    expect(restore.status).toBe(409);
  });
});

describe('gift links', () => {
  beforeEach(() => resetSentence(0));

  it('a gift makes one gold word on an ordinary place, once', async () => {
    const made = await json(api.post('/api/admin/partners', { name: 'Star', slug: 'star' }, ADMIN));
    const code = made.invite.code ?? made.invite;
    const b = await browser();
    const r = await b.post('/api/invite/redeem', { code, word: 'gift' });
    expect(r.status).toBe(200);
    const w = await r.json<any>();
    expect(w.tier).toBe(10);
    expect(w.number).toBe(2);
    expect((await b.post('/api/invite/redeem', { code, word: 'again' })).status).toBe(410);
  });
});

describe('pages and old links', () => {
  beforeEach(() => resetSentence(0));

  it('/w/:n shares a word and /w of a missing word goes to the sentence', async () => {
    await seedWords([{ number: 1, tier: 10, word: 'peace' }]);
    await env.DB.prepare(`UPDATE sqlite_sequence SET seq = 1 WHERE name = 'words'`).run();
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
    await env.DB.prepare(`UPDATE sqlite_sequence SET seq = 2 WHERE name = 'words'`).run();
    const ch = await json(api.get('/api/chunk/0'));
    expect(ch.words.map((w: any) => w.word)).toEqual(['peace', 'love']);
    const s = await json(api.get('/api/search?q=love'));
    expect(JSON.stringify(s)).toContain('love');
  });
});

// Word and counter integrity: one count source, a change feed with a version, atomic claims, fresh caches.
import { describe, it, expect, beforeEach } from 'vitest';
import { env } from 'cloudflare:test';
import { ADMIN, api, browser, json, paddleEvent, resetSentence, seedWords, sql, txnEvent } from './helpers';

const setSeq = (n: number) => env.DB.prepare(`UPDATE sqlite_sequence SET seq = ?1 WHERE name = 'words'`).bind(n).run();
async function paidGold(word = 'gold') {
  const b = await browser();
  const { orderId } = await json(b.post('/api/orders', { word, tier: 10 }));
  await paddleEvent(txnEvent('transaction.completed', orderId, 'txn_' + orderId.slice(0, 12), 'pri_test_10'));
  return (await json(api.get(`/api/orders/${orderId}`))).number as number;
}

describe('fresh environment', () => {
  it('starts with no words and no orders (no test seed)', async () => {
    // Runs before any reset: only the migrations have touched this database.
    expect((await sql(`SELECT COUNT(*) AS n FROM words`))[0].n).toBe(0);
    expect((await sql(`SELECT COUNT(*) AS n FROM orders`))[0].n).toBe(0);
  });
});

describe('change feed', () => {
  beforeEach(() => resetSentence(0));

  it('the first load carries a version, the total and the next number', async () => {
    await seedWords([{ number: 2 }, { number: 3 }]);
    await setSeq(99);
    const s = await json(api.get('/api/sentence?limit=50'));
    expect(typeof s.version).toBe('number');
    expect(s.total).toBe(2);
    expect(s.next).toBe(101); // #100 is a milestone seat kept for gold
  });

  it('a gold word filling an earlier seat reaches a reader who is past that number', async () => {
    await seedWords([{ number: 2 }, { number: 3 }]);
    await setSeq(3);
    const first = await json(api.get('/api/sentence?limit=50'));
    expect(await paidGold()).toBe(1);
    const feed = await json(api.get(`/api/sentence?since=${first.version}`));
    expect(feed.words.map((w: any) => w.number)).toContain(1);
    expect(feed.total).toBe(3);
    expect(feed.version).toBeGreaterThan(first.version);
  });

  it('a hidden word is listed as removed', async () => {
    await seedWords([{ number: 2 }, { number: 3 }]);
    await setSeq(3);
    const first = await json(api.get('/api/sentence?limit=50'));
    await api.post('/api/admin/hide', { number: 3 }, ADMIN);
    const feed = await json(api.get(`/api/sentence?since=${first.version}`));
    expect(feed.removed).toContain(3);
    expect(feed.total).toBe(1);
  });

  it('nothing new gives an empty list with the same version', async () => {
    await seedWords([{ number: 2 }]);
    const first = await json(api.get('/api/sentence?limit=50'));
    const feed = await json(api.get(`/api/sentence?since=${first.version}`));
    expect(feed.words).toEqual([]);
    expect(feed.version).toBe(first.version);
  });

  it('keeps the old ?after= link working for pages still open on the old script', async () => {
    await seedWords([{ number: 2 }, { number: 3 }]);
    await setSeq(3);
    const r = await json(api.get('/api/sentence?after=2'));
    expect(r.words.map((w: any) => w.number)).toEqual([3]);
  });
});

describe('atomic claims', () => {
  beforeEach(async () => {
    await resetSentence(0);
    await env.DB.prepare(`DROP TRIGGER IF EXISTS test_boom`).run();
  });

  it('a free word that fails to save does not use up the device', async () => {
    await env.DB.prepare(`CREATE TRIGGER test_boom BEFORE INSERT ON words WHEN NEW.word = 'boom' BEGIN SELECT RAISE(ABORT, 'boom'); END`).run();
    const b = await browser();
    expect((await b.post('/api/free', { word: 'boom' })).status).toBe(500);
    await env.DB.prepare(`DROP TRIGGER test_boom`).run();
    expect((await b.post('/api/free', { word: 'fine' })).status).toBe(200);
  });

  it('two redeems of one gift link at once make exactly one word', async () => {
    const made = await json(api.post('/api/admin/partners', { name: 'Star', slug: 'star2' }, ADMIN));
    const b1 = await browser(), b2 = await browser();
    const [r1, r2] = await Promise.all([
      b1.post('/api/invite/redeem', { code: made.invite.code, word: 'one' }),
      b2.post('/api/invite/redeem', { code: made.invite.code, word: 'two' }),
    ]);
    expect([r1.status, r2.status].sort()).toEqual([200, 410]);
    expect((await sql(`SELECT COUNT(*) AS n FROM words WHERE order_id LIKE 'invite_%'`))[0].n).toBe(1);
  });
});

describe('sentence pages stay fresh', () => {
  beforeEach(() => resetSentence(0));

  it('a gold word landing on seat #100 of a full, cached page shows on that page', async () => {
    await env.DB.prepare(`WITH RECURSIVE n(x) AS (SELECT 2 UNION ALL SELECT x + 1 FROM n WHERE x < 520)
      INSERT INTO words (number, order_id, word, tier, handle, country, lang, hidden, created_at)
      SELECT x, 'seed_' || x, 'w' || x, 0, NULL, 'OM', 'en', 0, '2026-01-01T00:00:00Z' FROM n WHERE x <> 100`).run();
    await setSeq(520);
    const before = await json(api.get('/api/chunk/0'));
    expect(before.full).toBe(true);
    expect(before.words.some((w: any) => w.number === 100)).toBe(false);
    expect(await paidGold()).toBe(1);
    expect(await paidGold('second')).toBe(100);
    const after = await json(api.get('/api/chunk/0'));
    expect(after.words.some((w: any) => w.number === 100)).toBe(true);
  });
});

describe('many readers at once', () => {
  beforeEach(() => resetSentence(0));

  it('overlapping refreshes never move the version backwards', async () => {
    await seedWords([{ number: 2 }]);
    const first = await json(api.get('/api/sentence?limit=50'));
    const b = await browser();
    const writes = Array.from({ length: 5 }, (_, i) => b.post('/api/free', { word: `x${i}` }));
    const reads = Array.from({ length: 30 }, () => json(api.get(`/api/sentence?since=${first.version}`)));
    await Promise.all([...writes, ...reads]);
    const max = (await sql(`SELECT MAX(seq) AS v FROM word_changes`))[0].v;
    const after = await json(api.get(`/api/sentence?since=${first.version}`));
    expect(after.version).toBe(max);
    const again = await json(api.get(`/api/sentence?since=${after.version}`));
    expect(again.version).toBe(max);
  });
});

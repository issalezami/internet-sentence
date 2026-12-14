// Payment reliability: an event log, one word per paid order, refunds in any order, clear order states.
import { describe, it, expect, beforeEach } from 'vitest';
import { env } from 'cloudflare:test';
import { ADMIN, api, browser, checkoutEvent, creemEvent, json, moneyBackEvent, resetSentence, signCreem, sql } from './helpers';

const P5 = 'prod_test_5', P10 = 'prod_test_10';
async function order(tier: 5 | 10 = 5, extra: Record<string, unknown> = {}) {
  const b = await browser();
  return (await json(b.post('/api/orders', { word: 'paid', tier, ...extra }))).orderId as string;
}
const orderState = async (id: string) => json(api.get(`/api/orders/${id}`));
const wordOf = async (id: string) => (await sql(`SELECT number, hidden FROM words WHERE order_id = ?1`, id))[0];

beforeEach(() => resetSentence(0));

describe('event log', () => {
  it('keeps each Creem event once, with what was done', async () => {
    const id = await order();
    const ev = checkoutEvent(id, 'txn_l1', P5);
    await creemEvent(ev);
    const again = await json(creemEvent(ev));
    expect(again.duplicate).toBe(true);
    const rows = await sql(`SELECT event_id, event_type, txn_id, order_id, result FROM payment_events WHERE event_id = ?1`, ev.id);
    expect(rows).toEqual([{ event_id: ev.id, event_type: 'checkout.completed', txn_id: 'txn_l1', order_id: id, result: 'completed' }]);
  });

  it('a second payment for an order that already has its word is logged for a refund, not a second word', async () => {
    const id = await order();
    await creemEvent(checkoutEvent(id, 'txn_p1', P5));
    const r = await json(creemEvent(checkoutEvent(id, 'txn_p2', P5)));
    expect(r.result).toBe('duplicate_payment');
    expect((await sql(`SELECT COUNT(*) AS n FROM words WHERE order_id = ?1`, id))[0].n).toBe(1);
    const summary = await json(api.get('/api/admin/summary', ADMIN));
    expect(summary.payments.duplicatePayments).toBe(1);
  });
});

describe('refunds and disputes', () => {
  it('a refund that arrives before the payment keeps the word out', async () => {
    const id = await order();
    await creemEvent(moneyBackEvent('txn_early'));
    await creemEvent(checkoutEvent(id, 'txn_early', P5));
    const w = await wordOf(id);
    expect(w === undefined || w.hidden === 1).toBe(true);
    expect((await orderState(id)).state).toBe('refunded');
  });

  it('a partial refund keeps the word and marks the order', async () => {
    const id = await order();
    await creemEvent(checkoutEvent(id, 'txn_pr', P5));
    await creemEvent(moneyBackEvent('txn_pr', 'refund.created', { refund_amount: 200 }));
    expect((await wordOf(id)).hidden).toBe(0);
    expect((await orderState(id)).state).toBe('partially_refunded');
  });

  it('a dispute hides the word', async () => {
    const id = await order();
    await creemEvent(checkoutEvent(id, 'txn_cb', P5));
    await creemEvent(moneyBackEvent('txn_cb', 'dispute.created'));
    expect((await wordOf(id)).hidden).toBe(1);
    expect((await orderState(id)).state).toBe('disputed');
  });

  it('a refund that has not gone through yet changes nothing', async () => {
    const id = await order();
    await creemEvent(checkoutEvent(id, 'txn_pa', P5));
    await creemEvent(moneyBackEvent('txn_pa', 'refund.created', { status: 'pending' }));
    expect((await wordOf(id)).hidden).toBe(0);
    expect((await orderState(id)).state).toBe('completed');
  });
});

describe('checkout and webhook checks', () => {
  it('opens a Creem checkout for the order and remembers its id', async () => {
    const b = await browser();
    const r = await json(b.post('/api/orders', { word: 'paid', tier: 10 }));
    expect(r.checkoutUrl).toBe(`https://checkout.creem.io/ch_${r.orderId}`);
    expect((await sql(`SELECT pay_checkout_id FROM orders WHERE id = ?1`, r.orderId))[0].pay_checkout_id).toBe(`ch_${r.orderId}`);
  });

  it('a webhook signed with another secret is refused', async () => {
    const id = await order();
    const body = JSON.stringify(checkoutEvent(id, 'txn_sig', P5));
    const r = await api.post('/api/creem/webhook', JSON.parse(body), { 'creem-signature': await signCreem(body, 'wrong-secret') });
    expect(r.status).toBe(401);
    expect((await orderState(id)).state).toBe('pending');
  });

  it('a live-mode payment does not count on a test-mode site (and the other way round)', async () => {
    const id = await order();
    await creemEvent(checkoutEvent(id, 'txn_mode', P5, { mode: 'live' }));
    expect((await orderState(id)).state).toBe('failed');
  });

  it('two units in one checkout make no word', async () => {
    const id = await order();
    await creemEvent(checkoutEvent(id, 'txn_units', P5, { units: 2 }));
    expect((await orderState(id)).state).toBe('failed');
  });
});

describe('order states for the page', () => {
  it('pending, then completed with its number', async () => {
    const id = await order(10);
    const p = await api.get(`/api/orders/${id}`);
    expect(p.status).toBe(202);
    expect((await p.json<any>()).state).toBe('pending');
    await creemEvent(checkoutEvent(id, 'txn_s1', P10));
    const done = await orderState(id);
    expect(done.state).toBe('completed');
    expect(done.status).toBe('completed'); // old pages read `status`
    expect(done.number).toBe(1);
  });

  it('an order with no payment after 30 minutes is reported as stuck', async () => {
    const id = await order();
    await env.DB.prepare(`UPDATE orders SET created_at = ?2 WHERE id = ?1`).bind(id, new Date(Date.now() - 31 * 60_000).toISOString()).run();
    expect((await orderState(id)).state).toBe('stuck');
  });

  it('the same checkout key returns the same order (no double checkout)', async () => {
    const b = await browser();
    const a = await json(b.post('/api/orders', { word: 'once', tier: 5, checkoutKey: 'k_1234567890abcdef' }));
    const c = await json(b.post('/api/orders', { word: 'once', tier: 5, checkoutKey: 'k_1234567890abcdef' }));
    expect(c.orderId).toBe(a.orderId);
    expect(c.checkoutUrl).toContain('checkout.creem.io');
  });
});

describe('reconciliation', () => {
  it('finds a paid order whose webhook never arrived and turns it into its word', async () => {
    const { reconcile } = await import('../../worker/payments');
    const id = await order(5);
    await env.DB.prepare(`UPDATE orders SET created_at = ?2 WHERE id = ?1`).bind(id, new Date(Date.now() - 20 * 60_000).toISOString()).run();
    const asked: string[] = [];
    const fakeCreem = async (url: string, init?: RequestInit) => {
      asked.push(url);
      expect(new Headers(init?.headers).get('x-api-key')).toBe('creem_test_key');
      return Response.json(checkoutEvent(id, 'ord_rc1', P5).object);
    };
    const out = await reconcile(env as any, fakeCreem as any);
    expect(out.completed).toBe(1);
    expect(asked[0]).toBe(`https://test-api.creem.io/v1/checkouts?checkout_id=ch_${id}`);
    expect((await orderState(id)).state).toBe('completed');
    const ev = await sql(`SELECT result FROM payment_events WHERE txn_id = 'ord_rc1'`);
    expect(ev.map((e) => e.result)).toEqual(['completed']);
  });

  it('leaves an unpaid checkout alone', async () => {
    const { reconcile } = await import('../../worker/payments');
    const id = await order(5);
    await env.DB.prepare(`UPDATE orders SET created_at = ?2 WHERE id = ?1`).bind(id, new Date(Date.now() - 20 * 60_000).toISOString()).run();
    const out = await reconcile(env as any, (async () => Response.json({ id: 'ch_x', status: 'pending' })) as any);
    expect(out).toEqual({ completed: 0, checked: 1 });
    expect((await orderState(id)).state).toBe('pending');
  });

  it('does nothing without a Creem API key', async () => {
    const { reconcile } = await import('../../worker/payments');
    const out = await reconcile({ ...env, CREEM_API_KEY: undefined } as any, (() => { throw new Error('no call'); }) as any);
    expect(out.skipped).toBe('no_api_key');
  });
});

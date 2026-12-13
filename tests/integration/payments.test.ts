// Payment reliability: an event log, one word per paid order, refunds in any order, clear order states.
import { describe, it, expect, beforeEach } from 'vitest';
import { env } from 'cloudflare:test';
import { ADMIN, api, browser, json, paddleEvent, resetSentence, sql, txnEvent } from './helpers';

const P5 = 'pri_test_5', P10 = 'pri_test_10';
async function order(tier: 5 | 10 = 5, extra: Record<string, unknown> = {}) {
  const b = await browser();
  return (await json(b.post('/api/orders', { word: 'paid', tier, ...extra }))).orderId as string;
}
const adjustment = (txn: string, action: string, extra: Record<string, unknown> = {}) => ({
  event_id: 'evt_adj_' + Math.random().toString(36).slice(2), event_type: 'adjustment.created',
  data: { id: 'adj_' + Math.random().toString(36).slice(2), action, status: 'approved', type: 'full', transaction_id: txn, ...extra },
});
const orderState = async (id: string) => json(api.get(`/api/orders/${id}`));
const wordOf = async (id: string) => (await sql(`SELECT number, hidden FROM words WHERE order_id = ?1`, id))[0];

beforeEach(() => resetSentence(0));

describe('event log', () => {
  it('keeps each Paddle event once, with what was done', async () => {
    const id = await order();
    const ev = txnEvent('transaction.completed', id, 'txn_l1', P5);
    await paddleEvent(ev);
    const again = await json(paddleEvent(ev));
    expect(again.duplicate).toBe(true);
    const rows = await sql(`SELECT event_id, event_type, txn_id, order_id, result FROM payment_events WHERE event_id = ?1`, ev.event_id);
    expect(rows).toEqual([{ event_id: ev.event_id, event_type: 'transaction.completed', txn_id: 'txn_l1', order_id: id, result: 'completed' }]);
  });

  it('a second payment for an order that already has its word is logged for a refund, not a second word', async () => {
    const id = await order();
    await paddleEvent(txnEvent('transaction.completed', id, 'txn_p1', P5));
    const r = await json(paddleEvent(txnEvent('transaction.completed', id, 'txn_p2', P5)));
    expect(r.result).toBe('duplicate_payment');
    expect((await sql(`SELECT COUNT(*) AS n FROM words WHERE order_id = ?1`, id))[0].n).toBe(1);
    const summary = await json(api.get('/api/admin/summary', ADMIN));
    expect(summary.payments.duplicatePayments).toBe(1);
  });
});

describe('refunds and disputes', () => {
  it('a refund that arrives before the payment keeps the word out', async () => {
    const id = await order();
    await paddleEvent(adjustment('txn_early', 'refund'));
    await paddleEvent(txnEvent('transaction.completed', id, 'txn_early', P5));
    const w = await wordOf(id);
    expect(w === undefined || w.hidden === 1).toBe(true);
    expect((await orderState(id)).state).toBe('refunded');
  });

  it('a partial refund keeps the word and marks the order', async () => {
    const id = await order();
    await paddleEvent(txnEvent('transaction.completed', id, 'txn_pr', P5));
    await paddleEvent(adjustment('txn_pr', 'refund', { type: 'partial' }));
    expect((await wordOf(id)).hidden).toBe(0);
    expect((await orderState(id)).state).toBe('partially_refunded');
  });

  it('a chargeback hides the word; a reversed chargeback brings it back', async () => {
    const id = await order();
    await paddleEvent(txnEvent('transaction.completed', id, 'txn_cb', P5));
    await paddleEvent(adjustment('txn_cb', 'chargeback'));
    expect((await wordOf(id)).hidden).toBe(1);
    expect((await orderState(id)).state).toBe('disputed');
    await paddleEvent(adjustment('txn_cb', 'chargeback_reverse'));
    expect((await wordOf(id)).hidden).toBe(0);
    expect((await orderState(id)).state).toBe('completed');
  });

  it('a refund still waiting for approval changes nothing', async () => {
    const id = await order();
    await paddleEvent(txnEvent('transaction.completed', id, 'txn_pa', P5));
    await paddleEvent(adjustment('txn_pa', 'refund', { status: 'pending_approval' }));
    expect((await wordOf(id)).hidden).toBe(0);
    expect((await orderState(id)).state).toBe('completed');
  });
});

describe('order states for the page', () => {
  it('pending, then completed with its number', async () => {
    const id = await order(10);
    const p = await api.get(`/api/orders/${id}`);
    expect(p.status).toBe(202);
    expect((await p.json<any>()).state).toBe('pending');
    await paddleEvent(txnEvent('transaction.completed', id, 'txn_s1', P10));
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
  });
});

describe('reconciliation', () => {
  it('finds a paid order whose webhook never arrived and turns it into its word', async () => {
    const { reconcile } = await import('../../worker/payments');
    const id = await order(5);
    await env.DB.prepare(`UPDATE orders SET created_at = ?2 WHERE id = ?1`).bind(id, new Date(Date.now() - 20 * 60_000).toISOString()).run();
    const asked: string[] = [];
    const fakePaddle = async (url: string, init?: RequestInit) => {
      asked.push(url);
      expect(new Headers(init?.headers).get('authorization')).toBe('Bearer test_api_key');
      return Response.json({ data: [{ id: 'txn_rc1', status: 'completed', custom_data: { order_id: id }, items: [{ price: { id: P5 }, quantity: 1 }] }], meta: { pagination: { has_more: false } } });
    };
    const out = await reconcile({ ...env, PADDLE_API_KEY: 'test_api_key' } as any, fakePaddle as any);
    expect(out.completed).toBe(1);
    expect(asked[0]).toContain('sandbox-api.paddle.com/transactions');
    expect((await orderState(id)).state).toBe('completed');
    const ev = await sql(`SELECT result FROM payment_events WHERE txn_id = 'txn_rc1'`);
    expect(ev.map((e) => e.result)).toEqual(['completed']);
  });

  it('does nothing without a Paddle API key', async () => {
    const { reconcile } = await import('../../worker/payments');
    const out = await reconcile({ ...env, PADDLE_API_KEY: undefined } as any, (() => { throw new Error('no call'); }) as any);
    expect(out.skipped).toBe('no_api_key');
  });
});

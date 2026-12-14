// Live push (behind LIVE_PUSH=on): after a word is written, every open page hears the new version
// over the existing "online now" WebSocket, so it can fetch the change at once instead of waiting to poll.
import { describe, it, expect, beforeEach } from 'vitest';
import { SELF } from 'cloudflare:test';
import { SITE, browser, resetSentence } from './helpers';

async function openSocket() {
  const r = await SELF.fetch(`${SITE}/api/online`, { headers: { upgrade: 'websocket', origin: SITE } });   // browsers always send Origin
  expect(r.status).toBe(101);
  const ws = r.webSocket!;
  ws.accept();
  const messages: any[] = [];
  ws.addEventListener('message', (e) => messages.push(JSON.parse(e.data as string)));
  return { ws, messages };
}

describe('live push', () => {
  beforeEach(() => resetSentence(0));

  it('an open page is told the new version right after a word is written', async () => {
    const { ws, messages } = await openSocket();
    const b = await browser();
    const w = await (await b.post('/api/free', { word: 'pushed' })).json<any>();
    for (let i = 0; i < 50 && !messages.some((m) => m.v === w.version); i++) await new Promise((r) => setTimeout(r, 20));
    expect(messages.some((m) => m.v === w.version)).toBe(true);
    ws.close();
  });
});

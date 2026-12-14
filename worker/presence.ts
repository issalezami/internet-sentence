// Live "online now" counter (Durable Object).
import { DurableObject } from 'cloudflare:workers';
import type { Env } from './env';

// ───────────── Online now ─────────────
// One Durable Object holds a WebSocket per open page and tells everyone how many there are.
// Uses the Hibernation API: while nothing changes the object sleeps and costs nothing, and
// sockets stay open. Clients never send messages (incoming messages are what's billed);
// the object pushes the count — when people join/leave (batched every 2 s) and every 30 s
// as a keep-alive. Outgoing WebSocket messages are free.
const MAX_SOCKETS = 20_000;

export class Presence extends DurableObject<Env> {
  async fetch(req: Request): Promise<Response> {
    if (req.headers.get('upgrade') !== 'websocket') return new Response('expected websocket', { status: 426 });
    // A ceiling well under what one object can hold, so a flood of fake visitors cannot exhaust it.
    if (this.ctx.getWebSockets().length >= MAX_SOCKETS) return new Response('busy', { status: 503 });
    const { 0: client, 1: server } = new WebSocketPair();
    this.ctx.acceptWebSocket(server);
    server.send(JSON.stringify({ online: this.ctx.getWebSockets().length }));
    await this.soon();
    return new Response(null, { status: 101, webSocket: client });
  }
  // Pages never send anything; a socket that does is not one of ours, so it is closed (incoming messages are billed).
  async webSocketMessage(ws: WebSocket) { try { ws.close(1008, 'no messages'); } catch {} }

  // ── Live push (LIVE_PUSH=on) ──
  // The Worker calls this after it writes to the sentence. Every open page gets {v: version} and fetches the
  // change at once. Bursts are merged: at most one message every 500 ms, always ending on the newest version.
  private lastSent = 0;
  private pendingV = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  async changed(version: number) {
    if (version <= this.pendingV) return;
    this.pendingV = version;
    const wait = this.lastSent + 500 - Date.now();
    if (wait <= 0) return this.sendVersion();
    if (!this.timer) this.timer = setTimeout(() => { this.timer = null; this.sendVersion(); }, wait);
  }
  private sendVersion() {
    this.lastSent = Date.now();
    const msg = JSON.stringify({ v: this.pendingV });
    for (const ws of this.ctx.getWebSockets()) { try { ws.send(msg); } catch {} }
  }
  async webSocketClose(ws: WebSocket) { try { ws.close(); } catch {} await this.soon(); }
  async webSocketError() { await this.soon(); }
  /** Broadcast within ~2 s, so a burst of joins becomes one message. */
  private async soon() {
    const at = await this.ctx.storage.getAlarm();
    if (!at || at > Date.now() + 2000) await this.ctx.storage.setAlarm(Date.now() + 2000);
  }
  async alarm() {
    const sockets = this.ctx.getWebSockets();
    const msg = JSON.stringify({ online: sockets.length });
    for (const ws of sockets) { try { ws.send(msg); } catch {} }
    if (sockets.length) await this.ctx.storage.setAlarm(Date.now() + 30_000); // keep-alive + refresh
  }
}

// The site's music and sound effects, shared by the home page and the whole-sentence page.
// Everything is synthesised with Web Audio, so there is nothing to download. Browsers only allow
// sound after a tap, so the context is created ("unlocked") on the first tap.
const store = { set: (k, v) => { try { localStorage.setItem(k, v); } catch {} } };
export const audio = { ctx: null, master: null, timer: 0, on: false, step: 0, next: 0, silent: null };
const BPM = 112, EIGHTH = 60 / BPM / 2;
// I–V–vi–IV in C: the "everyone sing along" progression.
const CHORDS = [[261.6, 329.6, 392.0], [196.0, 246.9, 293.7], [220.0, 261.6, 329.6], [174.6, 220.0, 261.6]];
const MELODY = [0, 1, 2, 1, 2, 1, 0, 2];

export function unlockAudio() {
  try {
    if (!audio.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      audio.ctx = new AC();
      audio.master = audio.ctx.createGain();
      audio.master.gain.value = 0.55;
      audio.master.connect(audio.ctx.destination);
    }
    // iPhone: Web Audio is muted by the silent switch unless the page plays as "media".
    if (navigator.audioSession) navigator.audioSession.type = 'playback';
    else if (!audio.silent) {
      audio.silent = new Audio('data:audio/wav;base64,UklGRkQDAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YSADAACAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgA==');
      audio.silent.loop = true; audio.silent.play().catch(() => {});
    }
    if (audio.ctx.state === 'suspended') audio.ctx.resume();
  } catch {}
}
function tone(f, at, len, type, vol) {
  const c = audio.ctx, o = c.createOscillator(), g = c.createGain();
  o.type = type; o.frequency.value = f;
  g.gain.setValueAtTime(0.0001, at);
  g.gain.exponentialRampToValueAtTime(vol, at + 0.015);
  g.gain.exponentialRampToValueAtTime(0.0001, at + len);
  o.connect(g); g.connect(audio.master); o.start(at); o.stop(at + len + 0.05);
}
function kick(at) {
  const c = audio.ctx, o = c.createOscillator(), g = c.createGain();
  o.frequency.setValueAtTime(140, at); o.frequency.exponentialRampToValueAtTime(45, at + 0.18);
  g.gain.setValueAtTime(0.22, at); g.gain.exponentialRampToValueAtTime(0.0001, at + 0.22);
  o.connect(g); g.connect(audio.master); o.start(at); o.stop(at + 0.25);
}
let noiseBuf = null;
function hat(at, vol) {
  const c = audio.ctx;
  if (!noiseBuf) { noiseBuf = c.createBuffer(1, c.sampleRate * 0.05, c.sampleRate); const d = noiseBuf.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1; }
  const src = c.createBufferSource(), hp = c.createBiquadFilter(), g = c.createGain();
  src.buffer = noiseBuf; hp.type = 'highpass'; hp.frequency.value = 7000;
  g.gain.setValueAtTime(vol, at); g.gain.exponentialRampToValueAtTime(0.0001, at + 0.04);
  src.connect(hp); hp.connect(g); g.connect(audio.master); src.start(at);
}
function playStep(s, at) {
  const bar = Math.floor(s / 8), i = s % 8, ch = CHORDS[bar % 4];
  tone(ch[MELODY[i]] * 2, at, 0.32, 'triangle', 0.06);           // bright arpeggio
  if (i === 0) { ch.forEach((f) => tone(f, at, EIGHTH * 7.5, 'sine', 0.035)); tone(ch[0] / 2, at, EIGHTH * 7, 'sine', 0.11); } // pad + bass
  if (i === 4) tone(ch[0] / 2, at, EIGHTH * 3, 'sine', 0.08);
  if (bar >= 2 && (i === 0 || i === 4)) kick(at);                  // the beat comes in after two bars
  if (bar >= 2 && i % 2 === 1) hat(at, 0.05);
}
// Look-ahead scheduler: timers are only used to queue notes ~0.2 s ahead on the audio clock,
// so the rhythm stays steady even when the page is busy.
function schedule() {
  while (audio.next < audio.ctx.currentTime + 0.2) { playStep(audio.step++, audio.next); audio.next += EIGHTH; }
}
export function startMusic() {
  unlockAudio();
  if (!audio.ctx) return;
  audio.step = 0; audio.next = audio.ctx.currentTime + 0.08;
  clearInterval(audio.timer); audio.timer = setInterval(schedule, 50);
  audio.on = true; store.set('music', 'on');
}
export function stopMusic() { clearInterval(audio.timer); audio.on = false; store.set('music', 'off'); }
document.addEventListener('visibilitychange', () => {   // no music from a background tab
  if (!audio.ctx) return;
  if (document.hidden) audio.ctx.suspend(); else { audio.ctx.resume(); if (audio.on) audio.next = audio.ctx.currentTime + 0.08; }
});
export function blip(tier) {
  if (!audio.ctx || audio.ctx.state !== 'running') return;
  const t = audio.ctx.currentTime + 0.02;
  (tier === 10 ? [784, 988, 1175, 1568] : tier === 5 ? [659, 880, 1047] : [880]).forEach((f, i) => tone(f, t + i * 0.08, 0.3, 'sine', 0.1));
}
/** Your word is in: a short rising fanfare that ends on a big chord — the "now share it" moment. */
export function fanfare() {
  unlockAudio();
  if (!audio.ctx) return;
  const t = audio.ctx.currentTime + 0.05;
  [523.3, 659.3, 784, 1046.5].forEach((f, i) => tone(f, t + i * 0.11, 0.35, 'triangle', 0.12));
  [523.3, 659.3, 784, 1046.5, 1318.5].forEach((f) => tone(f, t + 0.48, 1.6, 'sine', 0.07));
  kick(t + 0.48);
}
/** A small sparkle when someone taps a share button. */
export function sparkle() {
  if (!audio.ctx || audio.ctx.state !== 'running') return;
  const t = audio.ctx.currentTime + 0.01;
  [1568, 2093, 2637].forEach((f, i) => tone(f, t + i * 0.05, 0.18, 'sine', 0.06));
}

// Core Web Vitals on a LOCAL server, as a phone would see them (Moto G-class CPU: 4× slower, 390×844).
// Usage: node scripts/vitals-local.mjs http://127.0.0.1:8788/ [runs]
import { chromium } from '@playwright/test';
const [url = 'http://127.0.0.1:8788/', runs = '5'] = process.argv.slice(2);
if (!['127.0.0.1', 'localhost'].includes(new URL(url).hostname)) { console.error('local servers only'); process.exit(1); }
const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {});
const results = [];
for (let i = 0; i < Number(runs); i++) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true });
  const page = await ctx.newPage();
  const cdp = await ctx.newCDPSession(page);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  await page.addInitScript(() => {
    window.__v = { lcp: 0, cls: 0, inp: 0 };
    new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__v.lcp = e.startTime; }).observe({ type: 'largest-contentful-paint', buffered: true });
    new PerformanceObserver((l) => { for (const e of l.getEntries()) if (!e.hadRecentInput) window.__v.cls += e.value; }).observe({ type: 'layout-shift', buffered: true });
    new PerformanceObserver((l) => { for (const e of l.getEntries()) if (e.interactionId) window.__v.inp = Math.max(window.__v.inp, e.duration); }).observe({ type: 'event', buffered: true, durationThreshold: 16 });
  });
  // Outside hosts (fonts, Paddle) are blocked so the run is about our own page.
  await page.route(/^https?:\/\/(?!127\.0\.0\.1|localhost)/, (r) => r.abort());
  await page.goto(url, { waitUntil: 'load' });
  await page.waitForTimeout(1500);
  await page.tap('#word'); await page.keyboard.type('hello', { delay: 60 });
  await page.tap('.tier.gold').catch(() => {});
  await page.waitForTimeout(800);
  results.push(await page.evaluate(() => window.__v));
  await ctx.close();
}
await browser.close();
const med = (k) => { const s = results.map((r) => r[k]).sort((a, b) => a - b); return +s[Math.floor(s.length / 2)].toFixed(k === 'cls' ? 3 : 0); };
console.log(JSON.stringify({ runs: results.length, lcpMs: med('lcp'), inpMs: med('inp'), cls: med('cls'), targets: { lcpMs: 2500, inpMs: 200, cls: 0.1 } }));

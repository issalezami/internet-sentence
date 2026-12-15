import { test, expect, type Page } from '@playwright/test';

// Requests to outside hosts (fonts, Turnstile) fail in an offline test run; only our own errors count.
function ownErrors(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => {
    if (m.type() !== 'error') return;
    const where = m.location()?.url ?? '';
    if (where && !where.startsWith('http://127.0.0.1')) return;
    if (/Failed to load resource|ERR_|net::/.test(m.text())) return;
    errors.push(m.text());
  });
  return errors;
}

test.describe.configure({ mode: 'serial' });

test('home page loads without errors and shows the sentence', async ({ page }) => {
  const errors = ownErrors(page);
  await page.goto('/?lang=en');
  await expect(page.locator('#words')).toBeAttached();
  await expect(page.locator('#addBtn')).toBeVisible();
  expect(errors).toEqual([]);
});

test('everything is free: one card, no prices, no pricing page', async ({ page }) => {
  const errors = ownErrors(page);
  await page.goto('/?lang=en');
  await expect(page.locator('#tiers .gift.free')).toBeVisible();
  await expect(page.locator('#tiers [data-tier]')).toHaveCount(0);
  await expect(page.locator('#addBtn')).toContainText('free');
  await expect(page.locator('body')).not.toContainText('$5');
  await expect(page.locator('body')).not.toContainText('$10');
  await expect(page.locator('footer a[href*="pricing"], footer a[href*="refund"], footer a[href*="terms"], footer a[href*="privacy"]')).toHaveCount(0);
  await page.goto('/pricing');
  await expect(page).toHaveURL(/127\.0\.0\.1:\d+\/$/);
  await page.goto('/ar/terms');
  await expect(page).toHaveURL(/\/ar\/$/);
  await page.goto('/privacy');
  await expect(page).toHaveURL(/127\.0\.0\.1:\d+\/$/);
  expect(errors).toEqual([]);
});

test('search engines get the text without running scripts: / in English, /ar/ in Arabic', async ({ request }) => {
  const en = await (await request.get('/')).text();
  expect(en).toContain('<title>The whole world is writing one sentence — The Internet Sentence</title>');
  expect(en).toMatch(/<p class="sub" data-t="sub">Every person on the internet gets one word/);
  expect(en).toContain('<link rel="alternate" hreflang="ar" href="https://theinternetsentence.xyz/ar/">');
  expect(en).toContain('"@type":"WebSite"');
  const ar = await (await request.get('/ar/')).text();
  expect(ar).toContain('<html lang="ar">');
  expect(ar).toContain('<link rel="canonical" href="https://theinternetsentence.xyz/ar/">');
  expect(ar).toContain('<meta name="twitter:title" content="العالم كله يكتب جملة واحدة">');
  expect(ar).toContain('<span id="h1a">العالم كله</span>');
});

test('/ar/ opens in Arabic, and choosing another language moves the address with it', async ({ page }) => {
  const errors = ownErrors(page);
  await page.goto('/ar/');
  await expect(page.locator('#h1a')).toHaveText('العالم كله');
  await expect(page.locator('#root')).toHaveAttribute('dir', 'rtl');
  await page.locator('#lang').selectOption('es');
  await expect(page).toHaveURL(/\/es\/$/);
  await expect(page.locator('#root')).toHaveAttribute('dir', 'ltr');
  await page.locator('#lang').selectOption('en');
  await expect(page).toHaveURL(/127\.0\.0\.1:\d+\/$/);
  expect(errors).toEqual([]);
});

test('the enforced security policy blocks nothing the pages need', async ({ page }) => {
  const head = await page.request.get('/');
  expect(head.headers()['content-security-policy']).toContain("default-src 'self'");
  await page.addInitScript(() => {
    (window as any).__csp = [];
    document.addEventListener('securitypolicyviolation', (e) => (window as any).__csp.push(`${e.violatedDirective} ${e.blockedURI}`));
  });
  for (const path of ['/?lang=en', '/ar/', '/sentence', '/admin']) {
    await page.goto(path);
    await page.waitForLoadState('load');
    await page.waitForTimeout(400);
    // Google Fonts can't be reached from the test machine; that is a network failure, not a policy block.
    const blocked = (await page.evaluate(() => (window as any).__csp as string[])).filter((v) => !v.includes('fonts.g'));
    expect(blocked, path).toEqual([]);
    // the theme script inside the page ran (allowed by its hash)
    if (path !== '/admin') expect(await page.evaluate(() => document.documentElement.dataset.theme), path).toMatch(/^(night|paper)$/);
  }
});

test('two words are refused while typing, not joined', async ({ page }) => {
  await page.goto('/?lang=en');
  await page.fill('#word', 'two words');
  await expect(page.locator('#err')).toBeVisible();
  await expect(page.locator('#err')).toContainText('One word only');
  await expect(page.locator('#preview')).toBeEmpty();
  await page.fill('#word', 'fine');
  await expect(page.locator('#err')).toBeHidden();
});

test('a free word lands, and another open page sees it live', async ({ browser }) => {
  const watcher = await browser.newPage();
  await watcher.goto('/?lang=en');
  await expect(watcher.locator('#addBtn')).toBeVisible();

  const writer = await browser.newPage();
  const errors = ownErrors(writer);
  await Promise.all([writer.waitForResponse((r) => r.url().includes('/api/config')), writer.goto('/?lang=en')]);
  await writer.fill('#word', 'sunrise');
  await expect(watcher.locator('#onlineBar')).toBeVisible();   // the watcher's live socket is open
  const t0 = Date.now();
  await writer.click('#addBtn');
  await expect(writer.locator('#words')).toContainText('sunrise', { timeout: 10_000 });
  await expect(watcher.locator('#words')).toContainText('sunrise', { timeout: 20_000 });
  // Target: a new word visible on other open pages within 2 s (live push on).
  const seenAfter = Date.now() - t0;
  console.log(`word visible on the second page after ${seenAfter} ms`);
  expect(seenAfter).toBeLessThan(2_500);
  // The count on the watcher comes from the server: one word, not two.
  await expect(watcher.locator('#gCount')).toHaveText('1');
  // The writer's device has used its word: the card says so and the form is closed, also after a reload.
  await expect(writer.locator('#tiers .gift.done')).toBeVisible();
  await expect(writer.locator('#addBtn')).toBeHidden();
  await expect(writer.locator('#word')).toBeDisabled();
  await writer.reload();
  await expect(writer.locator('#tiers .gift.done')).toBeVisible();
  await expect(writer.locator('#word')).toBeDisabled();
  expect(errors).toEqual([]);
});

test('the full sentence page draws the wall', async ({ page }) => {
  const errors = ownErrors(page);
  await page.goto('/sentence?lang=en');
  await expect(page.locator('canvas').first()).toBeVisible();
  await expect(page.locator('#loading')).toHaveCount(0, { timeout: 10_000 });
  expect(errors).toEqual([]);
});

test('/w/1 style share links still lead to the sentence', async ({ request }) => {
  const r = await request.get('/w/999999', { maxRedirects: 0 });
  expect(r.status()).toBe(302);
  expect(r.headers()['location']).toContain('/sentence');
});

test('admin: log in with a session, nothing stored in the page, log out', async ({ page }) => {
  await page.goto('/admin');
  await page.fill('#pw', 'e2e-admin-password-123');
  await page.press('#pw', 'Enter');
  await expect(page.locator('#app')).toBeVisible();
  const stored = await page.evaluate(() => JSON.stringify({ ...sessionStorage }) + JSON.stringify({ ...localStorage }));
  expect(stored).not.toContain('e2e-admin-password-123');
  const cookies = await page.context().cookies();
  // On http://127.0.0.1 a Secure cookie is still kept by Chromium for localhost-like hosts.
  expect(cookies.some((c) => c.name === '__Host-adm' && c.httpOnly)).toBe(true);
  await page.reload();
  await expect(page.locator('#app')).toBeVisible();      // the session survives a reload
  await page.click('#logout');
  await expect(page.locator('#loginBox')).toBeVisible();
  await page.reload();
  await expect(page.locator('#loginBox')).toBeVisible(); // and is gone after logout
});

test.describe('the smiling globe', () => {
  for (const [width, lang] of [[1366, 'en'], [390, 'ar']] as const) {
    test(`turns by drag and keys, and a greeting fills the word (${width}px, ${lang})`, async ({ browser }) => {
      const page = await browser.newPage({ viewport: { width, height: 900 } });
      const errors = ownErrors(page);
      await page.goto(`/?lang=${lang}`);
      const stage = page.locator('.planet-stage');
      await expect(stage).toBeVisible({ timeout: 10_000 });
      await expect(page.locator('.globe-tag')).toHaveCount(4);
      await stage.scrollIntoViewIfNeeded();
      const snap = () => page.locator('.planet-stage canvas').evaluate((c: HTMLCanvasElement) => c.toDataURL().length + ':' + c.toDataURL().slice(-200));

      // Every greeting sits fully inside the screen and can be tapped.
      for (const box of await page.locator('.globe-tag').evaluateAll((els) => els.map((e) => e.getBoundingClientRect().toJSON()))) {
        expect(box.left).toBeGreaterThanOrEqual(0);
        expect(box.right).toBeLessThanOrEqual(width);
        expect(box.height).toBeGreaterThanOrEqual(24);
      }

      // Drag: the picture changes.
      const before = await snap();
      const b = (await stage.boundingBox())!;
      await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
      await page.mouse.down();
      await page.mouse.move(b.x + b.width / 2 + 120, b.y + b.height / 2 + 30, { steps: 8 });
      await page.mouse.up();
      await page.waitForTimeout(100);
      expect(await snap()).not.toBe(before);

      // Keyboard: arrows turn it once focused.
      await stage.focus();
      const k0 = await snap();
      await page.keyboard.press('ArrowRight');
      await page.waitForTimeout(100);
      expect(await snap()).not.toBe(k0);

      // Pressing «سلام» puts it in the word box, ready to edit before sending.
      await page.getByRole('button', { name: /سلام/ }).click();
      await expect(page.locator('#word')).toHaveValue('سلام');
      await expect(page.locator('#word')).toBeFocused();
      expect(errors).toEqual([]);
      await page.close();
    });
  }

  test('with reduced motion it stands still but can still be turned by hand', async ({ browser }) => {
    const ctx = await browser.newContext({ reducedMotion: 'reduce', viewport: { width: 1366, height: 900 } });
    const page = await ctx.newPage();
    await page.goto('/?lang=en');
    const canvas = page.locator('.planet-stage canvas');
    await expect(canvas).toBeVisible({ timeout: 10_000 });
    await page.waitForTimeout(300);
    const a = await canvas.evaluate((c: HTMLCanvasElement) => c.toDataURL());
    await page.waitForTimeout(800);
    expect(await canvas.evaluate((c: HTMLCanvasElement) => c.toDataURL())).toBe(a);   // no spinning on its own
    await page.locator('.planet-stage').focus();
    await page.keyboard.press('ArrowLeft');
    await page.waitForTimeout(100);
    expect(await canvas.evaluate((c: HTMLCanvasElement) => c.toDataURL())).not.toBe(a);
    await ctx.close();
  });
});

const smallestText = () => {
  let min = 99;
  for (const el of document.querySelectorAll('main *, header *, footer *')) {
    if (![...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())) continue;
    const r = el.getBoundingClientRect(); if (!r.width || !r.height) continue;
    if (el.closest('.globe-tag, .float, .stash, .fl, [hidden]')) continue;   // .fl: the small flag beside each word
    min = Math.min(min, parseFloat(getComputedStyle(el).fontSize));
  }
  return min;
};

test.describe('one screen on landscape desktops', () => {
  for (const [w, h, lang] of [[1280, 720, 'ar'], [1366, 768, 'en'], [1440, 900, 'ar'], [1920, 1080, 'en']] as const) {
    test(`${w}×${h} ${lang}: no page scrolling, every part in view, readable text`, async ({ browser }) => {
      const page = await browser.newPage({ viewport: { width: w, height: h } });
      await page.goto(`/?lang=${lang}`);
      await expect(page.locator('.globe-tag').first()).toBeVisible({ timeout: 10_000 });
      const m = await page.evaluate(() => ({ h: document.documentElement.scrollHeight, w: document.documentElement.scrollWidth }));
      expect(m.h).toBeLessThanOrEqual(h);
      expect(m.w).toBeLessThanOrEqual(w);
      for (const sel of ['h1', '#planet', '#sentenceBox', '#goal', '#word', '#addBtn', '#shareOpen', 'footer']) {
        const box = (await page.locator(sel).boundingBox())!;
        expect(box, sel).not.toBeNull();
        expect(box.y, sel).toBeGreaterThanOrEqual(0);
        expect(box.y + box.height, sel).toBeLessThanOrEqual(h);
      }
      expect(await page.evaluate(smallestText)).toBeGreaterThanOrEqual(14);
      // sharing and "why" open as windows from the header
      await page.click('#shareOpen');
      await expect(page.locator('#share')).toBeVisible();
      await page.click('#shareDlg .paneX');
      await expect(page.locator('#share')).toBeHidden();
      await page.click('#whyOpen');
      await expect(page.locator('#whyDlg .why')).toBeVisible();
      await page.close();
    });
  }

  for (const lang of ['en', 'ar']) {
    test(`phones (${lang}) keep the long page: no sideways scroll, readable text, share and why in the page`, async ({ browser }) => {
      const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
      await page.goto(`/?lang=${lang}`);
      await expect(page.locator('.globe-tag').first()).toBeVisible({ timeout: 10_000 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
      expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBeGreaterThan(844);
      await expect(page.locator('#shareOpen')).toBeHidden();
      await page.click('.go');
      await expect(page.locator('#word')).toBeInViewport();
      await page.locator('#share').scrollIntoViewIfNeeded();
      await expect(page.locator('#share')).toBeVisible();
      expect(await page.evaluate(smallestText)).toBeGreaterThanOrEqual(14);
      await page.close();
    });
  }
});

test('after a word lands, a personal card offers itself; sharing is the visitor’s choice', async ({ page }) => {
  const errors = ownErrors(page);
  await Promise.all([page.waitForResponse((r) => r.url().includes('/api/config')), page.goto('/?lang=ar')]);
  await page.fill('#handle', 'Issa');
  await page.fill('#word', 'Hope');
  await page.click('#addBtn');
  const dlg = page.locator('#cardDlg');
  await expect(dlg).toBeVisible({ timeout: 10_000 });
  await expect(page.locator('#cardTitle')).toHaveText('بطاقتك جاهزة');          // the window speaks the page's language
  const text = await page.locator('#cardText').inputValue();                   // the post itself is in English
  expect(text).toContain('My word is “Hope”.');
  expect(text).toContain('one word per person.');
  expect(text.trim().endsWith('http://127.0.0.1:8788') || /https?:\/\/\S+$/.test(text.trim())).toBe(true);
  await expect(page.locator('#cardNets a')).toHaveCount(6);
  expect(await page.locator('#cardNets a').first().getAttribute('href')).toContain('twitter.com/intent/tweet?text=My%20word%20is');
  // the image is a real 1080×1350 picture
  const size = await page.locator('#cardImg').evaluate((i) => new Promise((ok) => (i.complete && i.naturalWidth ? ok([i.naturalWidth, i.naturalHeight]) : (i.onload = () => ok([i.naturalWidth, i.naturalHeight])))));
  expect(size).toEqual([1080, 1350]);
  // nothing happens unless asked: "Not now" closes it, "My card" brings it back
  await page.click('#cardLater');
  await expect(dlg).toBeHidden();
  if (await page.locator('#shareOpen').isVisible()) await page.click('#shareOpen');   // on wide screens "My card" sits in the share window
  await page.click('#simgShare');
  await expect(dlg).toBeVisible();
  expect(errors).toEqual([]);
});

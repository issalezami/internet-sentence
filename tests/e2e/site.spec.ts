import { test, expect, type Page } from '@playwright/test';

// Requests to outside hosts (Paddle, fonts, Turnstile) fail in an offline test run; only our own errors count.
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

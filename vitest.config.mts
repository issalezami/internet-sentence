// Integration tests: run the real Worker inside workerd (Miniflare) with a fresh local D1 per test file.
// No network, no production secrets: every binding below is a test value.
import { defineConfig } from 'vitest/config';
import { cloudflareTest, readD1Migrations } from '@cloudflare/vitest-plugin';

export default defineConfig(async () => {
  const migrations = await readD1Migrations('worker/migrations');
  return {
    plugins: [
      cloudflareTest({
        wrangler: { configPath: './wrangler.jsonc' },
        miniflare: {
          bindings: {
            TEST_MIGRATIONS: migrations,
            PADDLE_ENV: 'sandbox',
            FEED_TTL_MS: '0',
            LIVE_PUSH: 'on',
            PADDLE_PRICE_5: 'pri_test_5',
            PADDLE_PRICE_10: 'pri_test_10',
            PADDLE_CLIENT_TOKEN: 'test_client_token',
            PADDLE_WEBHOOK_SECRET: 'test-webhook-secret',
            IP_SALT: 'test-ip-salt',
            ADMIN_PAGE_PASSWORD: 'test-admin-password',
            SITE_URL: 'https://theinternetsentence.xyz',
            CONTACT_EMAIL: 'contact@example.test',
          },
        },
      }),
    ],
    test: {
      include: ['tests/integration/**/*.test.ts'],
      setupFiles: ['tests/integration/setup.ts'],
    },
  };
});

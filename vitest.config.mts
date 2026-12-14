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
            FEED_TTL_MS: '0',
            LIVE_PUSH: 'on',
            TURNSTILE_OPTIONAL: '1',   // tests run without Turnstile; production refuses free words instead
            IP_SALT: 'test-ip-salt',
            ADMIN_PAGE_PASSWORD: 'test-admin-password',
            SITE_URL: 'https://theinternetsentence.xyz',
            CONTACT_EMAIL: 'contact@example.test',
          },
          // Every outbound request from the Worker lands here, never on the network.
          outboundService: async () => new Response('no network in tests', { status: 503 }),
        },
      }),
    ],
    test: {
      include: ['tests/integration/**/*.test.ts'],
      setupFiles: ['tests/integration/setup.ts'],
    },
  };
});

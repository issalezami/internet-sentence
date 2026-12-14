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
            CREEM_PRODUCT_5: 'prod_test_5',
            CREEM_PRODUCT_10: 'prod_test_10',
            CREEM_API_KEY: 'creem_test_key',
            CREEM_WEBHOOK_SECRET: 'test-webhook-secret',
            TURNSTILE_OPTIONAL: '1',   // tests run without Turnstile; production refuses free words instead
            IP_SALT: 'test-ip-salt',
            ADMIN_PAGE_PASSWORD: 'test-admin-password',
            SITE_URL: 'https://theinternetsentence.xyz',
            CONTACT_EMAIL: 'contact@example.test',
          },
          // A stand-in for Creem's API: every outbound request from the Worker lands here, never on the network.
          outboundService: async (req: Request) => {
            const u = new URL(req.url);
            if (u.host === 'test-api.creem.io' && u.pathname === '/v1/checkouts' && req.method === 'POST') {
              if (req.headers.get('x-api-key') !== 'creem_test_key') return new Response('bad key', { status: 401 });
              const b = (await req.json()) as { request_id: string; product_id: string };
              return Response.json({ id: `ch_${b.request_id}`, status: 'pending', product: b.product_id, request_id: b.request_id, checkout_url: `https://checkout.creem.io/ch_${b.request_id}` });
            }
            return new Response('no network in tests', { status: 503 });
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

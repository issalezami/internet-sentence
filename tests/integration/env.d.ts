// The bindings tests use, as `env` from 'cloudflare:test' (typed as Cloudflare.Env by the plugin).
declare namespace Cloudflare {
  interface Env {
    DB: D1Database;
    CACHE: KVNamespace;
    TEST_MIGRATIONS: import('@cloudflare/vitest-plugin').D1Migration[];
    PADDLE_WEBHOOK_SECRET: string;
  }
}

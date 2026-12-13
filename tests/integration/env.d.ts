declare module 'cloudflare:test' {
  interface ProvidedEnv {
    DB: D1Database;
    CACHE: KVNamespace;
    TEST_MIGRATIONS: import('@cloudflare/vitest-plugin').D1Migration[];
    PADDLE_WEBHOOK_SECRET: string;
  }
}

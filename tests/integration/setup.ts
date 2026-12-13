import { applyD1Migrations, env } from 'cloudflare:test';
// Every test file starts from the migrations alone, like a brand-new environment.
await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);

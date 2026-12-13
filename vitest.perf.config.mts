// Cost model run (tests/perf). Same local Workers runtime and fresh D1 as the integration tests.
import { defineConfig } from 'vitest/config';
import base from './vitest.config.mts';
export default defineConfig(async (env) => {
  const b: any = await (typeof base === 'function' ? (base as any)(env) : base);
  return { ...b, test: { ...b.test, include: ['tests/perf/**/*.perf.ts'], testTimeout: 600_000 } };
});

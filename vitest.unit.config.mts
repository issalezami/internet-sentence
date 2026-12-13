// Unit tests: pure functions only (rules, filters, text). Plain Node, no Workers runtime.
import { defineConfig } from 'vitest/config';
export default defineConfig({ test: { include: ['tests/unit/**/*.test.ts'], environment: 'node' } });

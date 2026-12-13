// Browser tests against a local Worker (scripts/e2e-server.sh). Run: npm run test:e2e
import { defineConfig } from '@playwright/test';

const PORT = Number(process.env.E2E_PORT || 8788);
export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 45_000,
  workers: 1,                       // one shared local database
  reporter: [['list']],
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    launchOptions: process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {},
    locale: 'en-US',
  },
  webServer: {
    command: 'bash scripts/e2e-server.sh',
    url: `http://127.0.0.1:${PORT}/api/config`,
    timeout: 120_000,
    reuseExistingServer: false,
  },
});

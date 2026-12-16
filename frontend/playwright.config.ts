import { defineConfig, devices } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';

// The two test settings come from backend/.env, unless the shell already has them.
try {
  const file = parseEnv(readFileSync(new URL('../backend/.env', import.meta.url), 'utf8'));
  for (const key of ['TEST_DATABASE_URL', 'TEST_CHROMIUM_PATH']) process.env[key] ||= file[key] ?? '';
} catch {
  // Without that file, as in CI, the shell's values are used.
}

// Uses the production builds of both parts, a real PostgreSQL database and stand-ins for every outside service.
export default defineConfig({
  testDir: './e2e',
  testMatch: '**/*.spec.ts',
  globalSetup: './e2e/global-setup.ts',
  fullyParallel: false,
  workers: 1,
  timeout: 90_000,
  expect: { timeout: 15_000 },
  reporter: process.env.CI ? [['github'], ['html', { open: 'never' }]] : 'list',
  use: {
    ...devices['Desktop Chrome'], baseURL: 'http://localhost:4173', trace: 'retain-on-failure', screenshot: 'only-on-failure', viewport: { width: 1366, height: 850 },
    launchOptions: { executablePath: process.env.TEST_CHROMIUM_PATH || undefined, args: ['--no-sandbox'] },
  },
});

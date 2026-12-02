import { defineConfig, devices } from '@playwright/test';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

export default defineConfig({
  testDir: './e2e',
  timeout: 240_000,
  expect: {
    timeout: 25_000,
  },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [['list']],
  use: {
    baseURL: 'http://127.0.0.1:5173',
    acceptDownloads: true,
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
  },
  projects: [
    {
      name: 'chromium',
      use: {
        ...devices['Desktop Chrome'],
      },
    },
  ],
  webServer: [
    {
      command: `"${path.join(ROOT_DIR, 'backend', '.venv', 'Scripts', 'python.exe')}" "${path.join(ROOT_DIR, 'backend', 'run.py')}"`,
      url: 'http://127.0.0.1:5000/api/v1/health',
      cwd: ROOT_DIR,
      reuseExistingServer: true,
      timeout: 60_000,
      env: {
        ...process.env,
        RATE_LIMIT_ML_PER_MINUTE: '150',
      },
    },
    {
      command: 'npm run dev -- --host 127.0.0.1 --port 5173',
      url: 'http://127.0.0.1:5173',
      cwd: __dirname,
      reuseExistingServer: true,
      timeout: 60_000,
    },
  ],
});

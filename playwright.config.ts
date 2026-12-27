import { defineConfig } from "@playwright/test";

const appUrl = "http://127.0.0.1:3100";
const secondAppUrl = "http://127.0.0.1:3105";
const mockUrl = "http://127.0.0.1:3101";
const demoEnv = {
  AIHUB_SANDBOX_BASE_URL: mockUrl,
  AIHUB_SANDBOX_E2E_MOCK_BASE_URL: mockUrl,
  AIHUB_PRODUCTION_BASE_URL: mockUrl,
  AIHUB_PRODUCTION_E2E_MOCK_BASE_URL: mockUrl,
  AIHUB_SANDBOX_WEB_SESSION_CLIENT_SECRET: "e2e-web-session-secret",
  AIHUB_PRODUCTION_WEB_SESSION_CLIENT_SECRET: "e2e-web-session-secret",
  AIHUB_SANDBOX_WRITING_EMBED_ID: "embed-e2e",
  AIHUB_TERMS_VERSION: "2026-01-01-dev",
  AIHUB_PRIVACY_POLICY_VERSION: "2026-01-01-dev",
};

export default defineConfig({
  testDir: "./tests/e2e",
  outputDir: "./test-results/playwright-artifacts",
  fullyParallel: false,
  // ponytail: mock state is global; add per-worker mock instances before raising workers.
  workers: 1,
  // 60s + one retry absorb CI runner load; the production-built servers
  // below remove dev-compile jitter, which is what used to eat the budget.
  timeout: 60_000,
  retries: 1,
  reporter: "list",
  globalTeardown: "./tests/e2e/contract-teardown.ts",
  use: {
    baseURL: appUrl,
    browserName: "chromium",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  expect: { timeout: 15_000 },
  webServer: [
    {
      name: "AIHUB mock",
      // The mock also serves the iframe bundle, which lives in a git-ignored
      // directory, so a clean checkout must build it first.
      command: "npm run build:embed && node tests/e2e/mock-aihub-server.mjs",
      url: `${mockUrl}/health`,
      reuseExistingServer: false,
      timeout: 60_000,
    },
    {
      name: "Next.js app",
      // Production build, not `next dev`: on-demand dev compilation made
      // whole tests time out under CI load (see timeout above).
      command: "npm run build:e2e && npm run start:e2e",
      url: `${appUrl}/app/login`,
      env: {
        API_BASE_URL: mockUrl,
        AIHUB_BASE_URL: mockUrl,
        CUSTOMER_WEB_ORIGIN: appUrl,
        AIHUB_WEB_SESSION_CLIENT_SECRET: "e2e-web-session-secret",
        E2E_TESTING: "1",
        NEXT_TELEMETRY_DISABLED: "1",
        ...demoEnv,
        // The second instance leaves this out, to cover a closed environment.
        AIHUB_PRODUCTION_WRITING_EMBED_ID: "embed-e2e",
      },
      reuseExistingServer: false,
      timeout: 600_000,
    },
    {
      name: "Second Next.js app instance",
      command: "npm run build:e2e && npm run start:e2e:secondary",
      url: `${secondAppUrl}/app/login`,
      env: {
        API_BASE_URL: mockUrl,
        AIHUB_BASE_URL: mockUrl,
        CUSTOMER_WEB_ORIGIN: appUrl,
        AIHUB_WEB_SESSION_CLIENT_SECRET: "e2e-web-session-secret",
        NEXT_DIST_DIR: ".next-e2e-secondary",
        NEXT_TELEMETRY_DISABLED: "1",
        ...demoEnv,
      },
      reuseExistingServer: false,
      timeout: 600_000,
    },
  ],
});

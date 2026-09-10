import { defineConfig, devices } from "@playwright/test";

const port = Number(process.env.CODEX_LOCAL_WORKSPACE_E2E_PORT ?? "5174");
const baseURL = `http://127.0.0.1:${port}`;

export default defineConfig({
  testDir: "tests/e2e",
  timeout: 30_000,
  expect: {
    timeout: 5_000
  },
  use: {
    baseURL,
    trace: "retain-on-failure"
  },
  webServer: {
    command:
      `CODEX_LOCAL_WORKSPACE_PORT=${port} CODEX_LOCAL_WORKSPACE_DATA_DIR=/tmp/codex-local-workspace-e2e-${port} npm run start -w apps/controller`,
    url: `${baseURL}/api/health`,
    reuseExistingServer: !process.env.CI && !process.env.CODEX_LOCAL_WORKSPACE_E2E_PORT,
    timeout: 20_000
  },
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"], channel: "chrome" }
    }
  ]
});

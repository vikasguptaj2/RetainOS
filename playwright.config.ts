import crypto from "node:crypto";
import { defineConfig, devices } from "@playwright/test";

const baseURL = process.env.PLAYWRIGHT_BASE_URL ?? "http://127.0.0.1:3005";
const e2eHarnessSecret =
  process.env.RETAINOS_E2E_HARNESS_SECRET?.trim() ||
  crypto.randomBytes(24).toString("hex");
process.env.RETAINOS_E2E_HARNESS_SECRET = e2eHarnessSecret;

export default defineConfig({
  testDir: "./tests/e2e",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 60_000,
  webServer: {
    command: "pnpm exec next start -p 3005",
    url: baseURL,
    reuseExistingServer: false,
    timeout: 90_000,
    env: {
      RETAINOS_ENABLE_ISOLATED_E2E_MOCKS: "true",
      RETAINOS_E2E_HARNESS_SECRET: e2eHarnessSecret,
    },
  },
  use: {
    baseURL,
    trace: "retain-on-failure",
  },
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"] },
    },
  ],
});

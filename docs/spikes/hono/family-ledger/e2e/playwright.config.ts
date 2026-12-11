import { defineConfig, devices } from "@playwright/test";

// .generated/family-ledger.spec.ts is wcstack's own spec (run.mjs writes it on every run); uploads.spec.ts is
// this app's. Each starts its own server per worker (ports 6100 and 6300 + 10 × the worker index): no webServer here.
export default defineConfig({
  testDir: ".",
  testMatch: [".generated/*.spec.ts", "*.spec.ts"],
  outputDir: "./test-results",
  fullyParallel: true,
  reporter: "list",
  expect: { timeout: 10_000 },
  use: { screenshot: "only-on-failure" },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
});

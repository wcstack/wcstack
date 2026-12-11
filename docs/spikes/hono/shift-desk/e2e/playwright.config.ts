import { defineConfig, devices } from "@playwright/test";

// .generated/shift-desk.spec.ts is wcstack's own spec (run.mjs writes it on every run). It starts its own
// server per worker (port 5700 + 10 × the worker index): no webServer here.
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

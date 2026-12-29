import { defineConfig, devices } from "@playwright/test";

// .generated/ssr-news.spec.ts is wcstack's own spec (run.mjs writes it on every run); prod.spec.ts,
// errors.spec.ts and seed.spec.ts are this app's. Each spec starts its own server per worker (ports 5000…,
// 5100…, 5200… and 5300…): no webServer here.
export default defineConfig({
  testDir: ".",
  testMatch: ["prod.spec.ts", "errors.spec.ts", "seed.spec.ts", "lite.spec.ts", ".generated/*.spec.ts"],
  outputDir: "./test-results",
  fullyParallel: true,
  reporter: "list",
  expect: { timeout: 10_000 },
  use: { screenshot: "only-on-failure" },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
});

import { defineConfig } from "@playwright/test";
export default defineConfig({ testDir: "test", workers: 1, reporter: "line", timeout: 20_000, outputDir: `test-results/${process.env.RUNTIME ?? "node"}` });

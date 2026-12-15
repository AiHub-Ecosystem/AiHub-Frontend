import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./tests",
  outputDir: "../../test-results/writing-micro",
  timeout: 30_000,
  use: { browserName: "chromium" },
});

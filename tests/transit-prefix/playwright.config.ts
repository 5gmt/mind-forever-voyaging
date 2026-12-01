import { defineConfig } from "@playwright/test";
import base from "../../playwright.config";

export default defineConfig({
  ...base,
  testDir: ".",
  outputDir: "../../test-results/transit-prefix",
  timeout: 25_000,
});

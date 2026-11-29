import { devices } from "@playwright/test";
import base from "./playwright.config.ts";

/**
 * The timeline evaluation (November 29, 2026): one made-up person, five years after linking, at
 * phone size. Local only: `pnpm -C apps/web audit:timeline`.
 */
export default {
  ...base,
  testDir: "e2e-audit",
  testMatch: "timeline.spec.ts",
  reporter: "list",
  retries: 0,
  workers: 1,
  timeout: 4 * 60 * 60 * 1000,
  use: { ...base.use, actionTimeout: 30_000, navigationTimeout: 30_000 },
  projects: [{ name: "phone", use: { ...devices["Pixel 7"], channel: "chrome" } }],
};

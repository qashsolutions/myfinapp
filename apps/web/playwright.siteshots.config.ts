import base from "./playwright.config.ts";

/**
 * The website's app screens (December 2, 2026): the timeline audit's made-up person at iPhone
 * width, light mode. Local only: `pnpm -C apps/web shots:site`.
 */
export default {
  ...base,
  testDir: "e2e-audit",
  testMatch: "site-shots.spec.ts",
  reporter: "list",
  retries: 0,
  workers: 1,
  timeout: 20 * 60 * 1000,
  use: {
    ...base.use,
    actionTimeout: 30_000,
    navigationTimeout: 30_000,
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
    colorScheme: "light",
    channel: "chrome",
  },
  projects: [{ name: "iphone-width" }],
};

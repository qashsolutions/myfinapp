/** The product name people see (owner decision, October 12, 2026). */
export const APP_NAME = "Qash";

/** What Qash is, under the logo (owner, December 2, 2026); the same words in emails and on the website. */
export const TAGLINE =
  "Personal budgeting and fiscal prudence for everyone. Privacy first, zero AI, no ads ever.";

/** The public website (chunk 1W). Terms and privacy open there as web pages. */
// `?.`: vite.config.ts loads this file (through pwa/manifest.ts) before Vite defines
// import.meta.env, so it must read as unset there.
export const SITE_URL =
  (import.meta.env?.VITE_SITE_URL as string | undefined) ?? "https://qash.solutions";
export const TERMS_URL = `${SITE_URL}/terms`;
export const PRIVACY_URL = `${SITE_URL}/privacy`;

/** The company, as on the website's footer (apps/site/src/data/site.ts COMPANY). */
export const COMPANY = "Qash Solutions Inc.";

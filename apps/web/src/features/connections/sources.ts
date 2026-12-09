/**
 * What Connections (`/me/connections`, December 8, 2026) knows about each way data gets in, and
 * the plain words it shows for each. Every Reads / Sends line was checked against the code that
 * does it; a new source checks its own before it joins.
 */

/** Banks and cards: read-only through Plaid (docs/security/linking.md "What the server stores
 * per connection": a sealed access token and the institution's name; rows pass through). */
export const BANK_READS = "Reads: transactions and balances, read-only, via Plaid.";
export const BANK_SENDS =
  "Sends: rows pass through our server, never kept. We keep a locked key and its name.";

/** Qash Orders (apps/extension/manifest.json: the `storage` permission only; no network call in
 * its code; it hands orders to the Qash tab with window.postMessage). */
export const EXTENSION_READS = "Reads: your Amazon orders, in this browser.";
export const EXTENSION_SENDS = "Sends: nothing anywhere. Hands orders to this Qash tab.";

/** Files read on this device (importers/, features/imports: no API call; import-flow.test). */
export const FILE_READS = "Reads: the files you pick, on this device.";
export const FILE_SENDS = "Sends: nothing. Your files stay here.";

/** The device's own facts an import source summarises. */
export interface ImportFacts {
  statements: number;
  /** The newest statement import's `created_at`, when there is one. */
  lastStatementAt: string | null;
}

export interface ImportSource {
  id: string;
  label: string;
  /** Where the row opens. */
  path: string;
  reads: string;
  sends: string;
  /** Whether this source has added anything yet. */
  used: (facts: ImportFacts) => boolean;
  /** One short line: what it added, or that nothing has come in yet. */
  line: (facts: ImportFacts, day: (iso: string) => string | null) => string;
}

/**
 * The import sources, in order. A new way to bring data in from a file (Switch to Qash, from
 * another app's export) is one more entry here.
 */
export const IMPORT_SOURCES: readonly ImportSource[] = [
  {
    id: "statements",
    label: "Statements",
    path: "/me/documents",
    reads: FILE_READS,
    sends: FILE_SENDS,
    used: (f) => f.statements > 0,
    line: (f, day) => {
      if (f.statements === 0) return "None added yet";
      const count = `${f.statements} ${f.statements === 1 ? "file" : "files"}`;
      const last = f.lastStatementAt ? day(f.lastStatementAt) : null;
      return last ? `${count} · last ${last}` : count;
    },
  },
];

/**
 * The bank sync in the app shell never leaves an unhandled rejection when the database closes
 * under it (November 29, 2026). CI failed now and then with "DatabaseClosedError: Database has
 * been closed" after every test passed: LinkedSync started `syncIfDue`, whose first read of
 * `accounts` met the database the next test's setup had just closed, and nothing caught it.
 * Signing out or deleting the account mid-sync closes it the same way. The backup and household
 * syncs already end in `ignoreClosed`; this is the same for the bank sync.
 */

import { render } from "@testing-library/react";
import type { ReactNode } from "react";
import { closeDb, openDb, type StackdDb, seedDefaults } from "../../src/data/db.ts";

/** The instance the shell holds: closing it doesn't swap it, as in the app. */
const held: { db: StackdDb | null } = { db: null };
vi.mock("../../src/data/DbProvider.tsx", () => ({
  useDb: () => ({ db: held.db }),
  DbProvider: ({ children }: { children: ReactNode }) => children,
}));

const { LinkedSync } = await import("../../src/features/linking/LinkedSync.tsx");

/** Run `act`, let the microtasks settle, and collect every rejection nobody handled. */
async function escapedFrom(act: () => Promise<void> | void): Promise<unknown[]> {
  const escaped: unknown[] = [];
  const onRejection = (reason: unknown) => escaped.push(reason);
  process.on("unhandledRejection", onRejection);
  try {
    await act();
    for (let i = 0; i < 30; i++) await new Promise((r) => setImmediate(r));
  } finally {
    process.off("unhandledRejection", onRejection);
  }
  return escaped;
}

describe("the bank sync when the database closes", () => {
  it("closed before its first read: nothing escapes", async () => {
    const db = openDb("u1");
    await seedDefaults(db);
    held.db = db;
    closeDb("u1"); // the next test's setup, or sign-out
    expect(db.isOpen()).toBe(false);
    const escaped = await escapedFrom(() => {
      render(<LinkedSync />);
    });
    expect(escaped).toEqual([]);
  });

  it("closed while the server is answering: nothing escapes", async () => {
    const db = openDb("u1");
    await seedDefaults(db);
    held.db = db;
    await db.accounts.put({
      id: "acct-chk",
      label: "Checking",
      type: "checking",
      last4: "0000",
      institution: "First Platypus Bank",
      currency: "USD",
      created_at: "2026-11-01T00:00:00Z",
      linked: { connection_id: "bc1", account_id: "acc-chk" },
    });
    let release!: () => void;
    const gate = new Promise<void>((r) => {
      release = r;
    });
    globalThis.fetch = async () => {
      await gate;
      return new Response(JSON.stringify({ available: true, connections: [] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    };
    const escaped = await escapedFrom(async () => {
      render(<LinkedSync />);
      for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r));
      closeDb("u1"); // signed out while /api/linking was out
      release();
    });
    expect(escaped).toEqual([]);
  });
});

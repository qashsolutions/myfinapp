import { screen, waitFor, within } from "@testing-library/react";
import { type Entry, openDb, seedDefaults } from "../../src/data/db.ts";
import { LAST_SYNC_KEY } from "../../src/features/linking/sync.ts";
import { todayIso } from "../../src/lib/format.ts";
import { installFakeApi, readySession } from "../fakeApi.ts";
import { renderApp } from "../render.tsx";

/**
 * A month still going is compared with the same days of the month before, and Money in & out
 * says when the numbers were last pulled (owner, December 1, 2026). Made-up rows.
 */
const stamp = "2026-01-01T12:00:00Z";
function row(id: string, over: Partial<Entry>): Entry {
  return {
    id,
    date: todayIso(),
    amount_cents: 10000,
    direction: "in",
    merchant: id,
    clean_description: id,
    raw_description: id,
    category_id: "cat-paycheck",
    account_id: "acct-cash",
    source: "manual",
    receipt_id: null,
    import_id: null,
    is_transfer: false,
    transfer_pair_id: null,
    split_parent_id: null,
    is_recurring: false,
    created_at: stamp,
    updated_at: stamp,
    ...over,
  };
}

it("compares this month so far with the same days of the month before", async () => {
  const today = todayIso();
  const day = Number(today.slice(8, 10));
  const now = new Date();
  const prev = new Date(Date.UTC(now.getFullYear(), now.getMonth() - 1, 1));
  const prevMonth = prev.toISOString().slice(0, 7);
  const prevDays = new Date(
    Date.UTC(prev.getUTCFullYear(), prev.getUTCMonth() + 1, 0),
  ).getUTCDate();
  const through = Math.min(day, prevDays);
  const db = openDb("u1");
  await seedDefaults(db);
  await db.entries.bulkAdd([
    // Covers the month before whole, so it can be compared (invariant 51).
    row("cover", { date: `${prevMonth}-01`, amount_cents: 10000 }),
    row("now", { date: `${today.slice(0, 7)}-01`, amount_cents: 10000 }),
    // After the same days of the month before: left out of the comparison.
    ...(through < prevDays
      ? [
          row("later", {
            date: `${prevMonth}-${String(prevDays).padStart(2, "0")}`,
            amount_cents: 400000,
          }),
        ]
      : []),
  ]);
  installFakeApi({ session: readySession() });
  renderApp("/money");
  const name = prev.toLocaleString("en-US", { month: "long", timeZone: "UTC" });
  await waitFor(() =>
    expect(
      screen.getByText((_, el) => el?.className === "compare" && /^vs /.test(el.textContent ?? "")),
    ).toHaveTextContent(`vs ${name} 1–${through}: you kept $0.00 more`),
  );
});

it("still compares when the same days of the month before hold nothing yet", async () => {
  const today = todayIso();
  const day = Number(today.slice(8, 10));
  const now = new Date();
  const prev = new Date(Date.UTC(now.getFullYear(), now.getMonth() - 1, 1));
  const prevMonth = prev.toISOString().slice(0, 7);
  const prevDays = new Date(
    Date.UTC(prev.getUTCFullYear(), prev.getUTCMonth() + 1, 0),
  ).getUTCDate();
  if (day >= prevDays) return; // the whole month before is "the same days": nothing to test
  const db = openDb("u1");
  await seedDefaults(db);
  await db.statement_imports.add({
    id: "imp",
    account_id: "acct-cash",
    period_start: `${prevMonth}-01`,
    period_end: `${prevMonth}-${String(prevDays).padStart(2, "0")}`,
    created_at: stamp,
  } as never);
  await db.entries.bulkAdd([
    row("now", { date: `${today.slice(0, 7)}-01`, amount_cents: 10000 }),
    row("later", {
      date: `${prevMonth}-${String(prevDays).padStart(2, "0")}`,
      amount_cents: 400000,
    }),
  ]);
  installFakeApi({ session: readySession() });
  renderApp("/money");
  const name = prev.toLocaleString("en-US", { month: "long", timeZone: "UTC" });
  await waitFor(() =>
    expect(
      screen.getByText((_, el) => el?.className === "compare" && /^vs /.test(el.textContent ?? "")),
    ).toHaveTextContent(`vs ${name} 1–${day}: you kept $100.00 more`),
  );
  expect(screen.queryByText(/^No entries in/)).toBeNull();
});

it("says when the numbers were last pulled from the bank, with Refresh", async () => {
  const db = openDb("u1");
  await seedDefaults(db);
  await db.accounts.add({
    id: "acct-chk",
    name: "Checking",
    type: "checking",
    institution: "Example Bank",
    linked: { connection_id: "c1", account_id: "p1" },
    created_at: stamp,
  } as never);
  await db.settings.put({
    key: LAST_SYNC_KEY,
    value: new Date(Date.now() - 5 * 60_000).toISOString(),
    updated_at: stamp,
  });
  installFakeApi({ session: readySession() });
  renderApp("/money");
  const status = await screen.findByText(/^Updated from Example Bank · /);
  expect(status).toHaveTextContent("5 min ago");
  expect(
    within(status.parentElement as HTMLElement).getByRole("button", { name: "Refresh" }),
  ).toBeEnabled();
});

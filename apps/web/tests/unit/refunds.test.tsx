/**
 * Refunds and price rises (owner, December 5, 2026): a charge marked "Waiting for a refund" is
 * watched for money in from the same merchant, nudged after 14 days; a confirmed bill's charge
 * above its usual amount is flagged in New entries. Values worked out by hand.
 */
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { type Entry, openDb, type RecurringSeries, seedDefaults } from "../../src/data/db.ts";
import { inboxItems } from "../../src/features/inbox/inbox.ts";
import { refundViews } from "../../src/features/refunds/refunds.ts";
import { installFakeApi, readySession } from "../fakeApi.ts";
import { renderApp } from "../render.tsx";

const TODAY = new Date("2026-10-20T12:00:00");

function row(
  id: string,
  date: string,
  merchant: string,
  cents: number,
  direction: "in" | "out",
  extra: Partial<Entry> = {},
): Entry {
  return {
    id,
    date,
    amount_cents: cents,
    direction,
    merchant,
    clean_description: merchant.toUpperCase(),
    raw_description: null,
    category_id: direction === "in" ? "cat-refunds" : "cat-shopping",
    account_id: "acct-cash",
    source: "manual",
    receipt_id: null,
    import_id: null,
    is_transfer: false,
    transfer_pair_id: null,
    split_parent_id: null,
    is_recurring: false,
    created_at: `${date}T10:00:00.000Z`,
    updated_at: `${date}T10:00:00.000Z`,
    ...extra,
  } as Entry;
}

describe("refundViews", () => {
  it("adds up money in from the same merchant since the charge, and nudges at 14 days", () => {
    const shoes = row("s", "2026-10-01", "Shoe Barn", 5000, "out", {
      refund_wait: { cents: 5000, since: "2026-10-01" },
    });
    const part = row("p", "2026-10-03", "shoe barn", 3000, "in");
    const before = row("b", "2026-09-28", "Shoe Barn", 9999, "in"); // before the charge: not it
    const days = (n: number) => () => n;
    expect(refundViews([shoes, part, before], days(13))[0]).toMatchObject({
      backCents: 3000,
      status: "waiting",
    });
    expect(refundViews([shoes, part, before], days(14))[0]?.status).toBe("late");
    const rest = row("r", "2026-10-05", "Shoe Barn", 2000, "in");
    expect(refundViews([shoes, part, rest], days(19))[0]).toMatchObject({
      backCents: 5000,
      status: "back",
    });
  });
});

describe("price rises", () => {
  it("flags a confirmed bill's charge above its usual amount", () => {
    const series = {
      id: "s1",
      payee: "CITY UTILITIES",
      label: "City Utilities",
      kind: "bill",
      expected_cents: 8000,
      interval: "monthly",
      next_date: "2026-11-05",
      status: "confirmed",
      source: "detected",
      account_id: null,
    } as RecurringSeries;
    const items = inboxItems(
      [
        row("old", "2026-09-05", "City Utilities", 8000, "out", {
          source: "linked",
          created_at: "2026-09-05T10:00:00Z",
        }),
        row("new", "2026-10-05", "City Utilities", 9500, "out", {
          source: "linked",
          created_at: "2026-10-05T10:00:00Z",
        }),
        row("same", "2026-10-06", "City Utilities", 8000, "out", {
          source: "linked",
          created_at: "2026-10-06T10:00:00Z",
        }),
      ],
      "2026-10-01T00:00:00Z",
      [series],
    );
    expect(items.find((i) => i.entry.id === "new")?.flags).toContain("price_up");
    expect(items.find((i) => i.entry.id === "same")?.flags).not.toContain("price_up");
  });
});

describe("Refunds on screen", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(TODAY);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("marks a charge from the editor", async () => {
    const user = userEvent.setup();
    const db = openDb("u1");
    await seedDefaults(db);
    await db.entries.bulkAdd([row("shoes", "2026-10-01", "Shoe Barn", 5000, "out")]);
    installFakeApi({ session: readySession() });
    renderApp("/entries/shoes");
    // Marked on Oct 20 (today): watching, not late, so Home stays quiet about it
    await user.click(await screen.findByRole("switch", { name: /Waiting for a refund/ }));
    await waitFor(async () =>
      expect((await db.entries.get("shoes"))?.refund_wait).toEqual({
        cents: 5000,
        since: "2026-10-20",
      }),
    );
  });

  it("shows a late refund on Home and New entries; Got it clears it", async () => {
    const user = userEvent.setup();
    const db = openDb("u1");
    await seedDefaults(db);
    await db.entries.bulkAdd([
      row("shoes", "2026-10-01", "Shoe Barn", 5000, "out", {
        refund_wait: { cents: 5000, since: "2026-10-01" },
      }),
    ]);
    installFakeApi({ session: readySession() });
    renderApp("/");
    const home = await screen.findByRole("link", { name: "Open Refunds" });
    expect(home).toHaveTextContent("Late");
    expect(home).toHaveTextContent("1 late · worth a call");
    await user.click(home);
    const card = await screen.findByRole("region", { name: "Refunds" });
    const one = within(card).getByRole("region", { name: "Refund from Shoe Barn" });
    expect(one).toHaveTextContent("Still not back · worth a call");
    await user.click(within(one).getByRole("button", { name: "Got it" }));
    await waitFor(() => expect(screen.queryByRole("region", { name: "Refunds" })).toBeNull());
    expect((await db.entries.get("shoes"))?.refund_wait).toBeNull();
  });
});

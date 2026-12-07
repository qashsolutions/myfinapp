import { addDays, iso, parseDate } from "@stackd/rules/dates";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { toBase64url } from "../../src/data/backup/crypto.ts";
import {
  closeDb,
  deleteDb,
  type Entry,
  openDb,
  type PayStub,
  type StackdDb,
  seedDefaults,
} from "../../src/data/db.ts";
import { resetEntitlements } from "../../src/features/billing/entitlements.ts";
import {
  HOUSEHOLD_ID,
  HOUSEHOLD_KEY,
  PARTNER_PAYCHECK,
  SHARE_PAYCHECK,
  syncHousehold,
} from "../../src/features/household/householdSync.ts";
import { setSharePaycheck } from "../../src/features/household/useHousehold.ts";
import {
  IRS_RETIREMENT_LIMITS,
  IRS_SOCIAL_SECURITY,
} from "../../src/features/paycheck/YearCards.tsx";
import { todayIso } from "../../src/lib/format.ts";
import {
  emptyHouseholds,
  type FakeHouseholds,
  freeBilling,
  installFakeApi,
  readySession,
} from "../fakeApi.ts";
import { readableIn } from "../leaks.ts";
import { renderApp } from "../render.tsx";

/**
 * Paycheck Together (owner, December 7, 2026): each partner chooses Share my paycheck; the
 * paychecks travel only as ciphertext under the household key, show only while both share, and
 * leave the partner's device once sharing stops. Yearly limits are a link to IRS.gov, never a
 * number of ours. Made-up people and pay.
 */
const stamp = "2026-01-01T12:00:00Z";
const KEY = toBase64url(new Uint8Array(32).fill(7));
let n = 0;
const ago = (days: number) => iso(addDays(parseDate(todayIso()), -days));

function pay(daysAgo: number, cents: number, merchant: string): Entry {
  n += 1;
  return {
    id: `p${n}`,
    date: ago(daysAgo),
    amount_cents: cents,
    direction: "in",
    merchant,
    clean_description: merchant,
    raw_description: merchant,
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
  };
}

const connected = () => ({ ...freeBilling(), plan: "connected" as const });
const maya = () =>
  readySession({
    user: { id: "u1", email: "maya@example.com", display_name: "Maya R.", look: "modern" },
  });
const dev = () =>
  readySession({
    user: { id: "u2", email: "dev@example.com", display_name: "Dev P.", look: "modern" },
  });

function household(): FakeHouseholds {
  const member = (user_id: string, display_name: string) => ({
    user_id,
    display_name,
    named: true,
    initial: display_name[0] ?? "?",
    joined_at: stamp,
    left_at: null,
  });
  return {
    seq: 1,
    rows: [
      {
        id: "hh1",
        owner_id: "u1",
        created_at: stamp,
        members: [member("u1", "Maya R."), member("u2", "Dev P.")],
        invite: null,
        blobs: [],
      },
    ],
  };
}

async function joined(db: StackdDb) {
  await seedDefaults(db);
  await db.settings.put({ key: HOUSEHOLD_ID, value: "hh1", updated_at: stamp });
  await db.settings.put({ key: HOUSEHOLD_KEY, value: KEY, updated_at: stamp });
}

async function asDev(households: FakeHouseholds, run: (db: StackdDb) => Promise<void>) {
  installFakeApi({ session: dev(), billing: connected(), households });
  const db = openDb("u2");
  await joined(db);
  await db.entries.bulkAdd([2, 16, 30, 44, 58].map((d) => pay(d, 198000, "GLOBEX PAYROLL")));
  await run(db);
  closeDb("u2");
  await deleteDb("u2");
  resetEntitlements();
}

describe("Paycheck Together", () => {
  let db: StackdDb;
  beforeEach(async () => {
    n = 0;
    db = openDb("u1");
  });
  afterEach(async () => {
    closeDb("u2");
    await deleteDb("u2");
  });

  it("nothing about pay is sent until someone shares; then only ciphertext", async () => {
    const households = household();
    await asDev(households, async (devDb) => {
      await syncHousehold(devDb, "u2", todayIso());
      expect(households.rows[0]?.blobs.find((b) => b.kind === "paycheck")).toBeUndefined();
      await setSharePaycheck(devDb, "u2", true);
    });
    const blob = households.rows[0]?.blobs.find((b) => b.kind === "paycheck");
    expect(blob?.author_id).toBe("u2");
    for (const w of ["198000", "Globex", "GLOBEX"])
      expect(readableIn(blob?.ciphertext ?? "", w), w).toBe(false);
  });

  it("both share: Together shows each paycheck side by side; one stops and it goes", async () => {
    const households = household();
    await asDev(households, (devDb) => setSharePaycheck(devDb, "u2", true));

    installFakeApi({ session: maya(), billing: connected(), households });
    await joined(db);
    await db.entries.bulkAdd([4, 18, 32, 46, 60].map((d) => pay(d, 214000, "ACME CORP PAYROLL")));
    // Maya hasn't shared: Dev's paychecks reach her device but aren't shown
    await syncHousehold(db, "u1", todayIso());
    expect((await db.settings.get(PARTNER_PAYCHECK))?.value).toBeTruthy();
    const view = renderApp("/paycheck");
    await screen.findByRole("group", { name: "Your paycheck" });
    expect(screen.queryByRole("radio", { name: "Together" })).toBeNull();

    await setSharePaycheck(db, "u1", true);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("radio", { name: "Together" }));
    const card = await screen.findByRole("group", { name: "Paychecks together" });
    expect(card).toHaveTextContent("You and Dev P.");
    await waitFor(() => expect(card).toHaveTextContent("$2,140.00"));
    expect(card).toHaveTextContent("Dev P.");
    expect(card).toHaveTextContent("$1,980.00");
    const every = screen.getByRole("group", { name: "Every paycheck, both of you" });
    expect(within(every).getAllByRole("listitem").length).toBe(10);
    view.unmount();

    // Dev stops sharing: an empty blob goes, and Maya's copy is gone at the next pull
    await asDev(households, async (devDb) => {
      await devDb.settings.put({ key: SHARE_PAYCHECK, value: true, updated_at: stamp });
      await setSharePaycheck(devDb, "u2", false);
    });
    installFakeApi({ session: maya(), billing: connected(), households });
    await syncHousehold(db, "u1", todayIso());
    expect(await db.settings.get(PARTNER_PAYCHECK)).toBeUndefined();
    renderApp("/paycheck");
    await screen.findByRole("group", { name: "Your paycheck" });
    expect(screen.queryByRole("radio", { name: "Together" })).toBeNull();
  });

  it("the Share my paycheck switch is on the household screen", async () => {
    const households = household();
    installFakeApi({ session: maya(), billing: connected(), households });
    await joined(db);
    const user = userEvent.setup();
    renderApp("/me/household");
    const sw = await screen.findByRole("switch", { name: /Share my paycheck/ });
    expect(sw).not.toBeChecked();
    await user.click(sw);
    await waitFor(() =>
      expect(households.rows[0]?.blobs.some((b) => b.kind === "paycheck")).toBe(true),
    );
  });

  it("yearly limits are a link to IRS.gov, never a number of ours", async () => {
    installFakeApi({ session: maya() });
    await seedDefaults(db);
    await db.entries.bulkAdd([4, 18, 32, 46, 60].map((d) => pay(d, 214000, "ACME CORP PAYROLL")));
    const lines: PayStub["lines"] = [
      { label: "Social Security", group: "taxes", cents: 18600, ytd_cents: 427800 },
      { label: "401(k)", group: "retirement", cents: 18000, ytd_cents: 414000 },
    ];
    await db.pay_stubs.add({
      id: "s1",
      employer: "ACME CORP PAYROLL",
      pay_date: ago(4),
      gross_cents: 300000,
      lines,
      net_cents: 263400,
      entry_id: null,
      source: "pdf",
      ytd_gross_cents: 6900000,
      ytd_net_cents: 6057800,
      created_at: stamp,
      updated_at: stamp,
    });
    renderApp("/paycheck");
    const know = await screen.findByRole("group", { name: "Worth knowing" });
    const limits = within(know).getByRole("link", { name: "This year's limits on IRS.gov" });
    expect(limits).toHaveAttribute("href", IRS_RETIREMENT_LIMITS);
    expect(limits).toHaveAttribute("rel", "noopener noreferrer");
    const year = screen.getByRole("group", { name: `${todayIso().slice(0, 4)} so far` });
    expect(
      within(year).getByRole("link", { name: "Social Security limits on IRS.gov" }),
    ).toHaveAttribute("href", IRS_SOCIAL_SECURITY);
    expect(know).not.toHaveTextContent(/limit is|left to|room/i);
  });
});

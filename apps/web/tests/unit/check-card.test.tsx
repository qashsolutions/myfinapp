import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { type Entry, openDb, seedDefaults } from "../../src/data/db.ts";
import { CHECKED } from "../../src/features/money/check.ts";
import { todayIso } from "../../src/lib/format.ts";
import { installFakeApi, readySession } from "../fakeApi.ts";
import { renderApp } from "../render.tsx";

/**
 * Check on Money in & out (owner decision, November 30, 2026): the rows that change a month
 * most, each asked once, confirmed together. Made-up rows only.
 */
function row(id: string, over: Partial<Entry>): Entry {
  return {
    id,
    date: todayIso(),
    amount_cents: 1000,
    direction: "out",
    merchant: id,
    clean_description: id,
    raw_description: id,
    category_id: null,
    account_id: "acct-chk",
    source: "linked",
    receipt_id: null,
    import_id: null,
    is_transfer: false,
    transfer_pair_id: null,
    split_parent_id: null,
    is_recurring: false,
    created_at: "2026-11-01T00:00:00Z",
    updated_at: "2026-11-01T00:00:00Z",
    ...over,
  };
}

async function seed() {
  const db = openDb("u1");
  await seedDefaults(db);
  await db.accounts.bulkAdd([
    { id: "acct-chk", name: "Checking", type: "checking", created_at: "2026-09-01T00:00:00Z" },
    { id: "acct-card", name: "Card", type: "credit_card", created_at: "2026-09-01T00:00:00Z" },
  ] as never);
  await db.entries.bulkAdd([
    row("EXAMPLE BROKERAGE", { amount_cents: 25000, category_id: "cat-investing" }),
    row("EXAMPLE BROKERAGE 2", {
      merchant: "EXAMPLE BROKERAGE",
      clean_description: "EXAMPLE BROKERAGE",
      amount_cents: 15000,
      category_id: "cat-investing",
    }),
    row("OTHER CARD PAYMENT", { amount_cents: 120000, category_id: "cat-debt-payoff" }),
    row("back", {
      merchant: "CARD REFUND",
      direction: "in",
      amount_cents: 250000,
      is_transfer: true,
      transfer_pair_id: "back-card",
    }),
    row("back-card", {
      merchant: "CREDIT BALANCE REFUND",
      account_id: "acct-card",
      amount_cents: 250000,
      is_transfer: true,
      transfer_pair_id: "back",
    }),
  ]);
  return db;
}

it("asks once per merchant, confirms everything ticked, and remembers", async () => {
  const db = await seed();
  installFakeApi({ session: readySession() });
  const user = userEvent.setup();
  renderApp("/money");
  const rows = await screen.findByRole("list", { name: "Rows to check" });
  expect(within(rows).getAllByRole("listitem")).toHaveLength(3); // the brokerage once
  expect(screen.getByText("3 rows to check · fixes your month")).toBeInTheDocument();
  expect(within(rows).getByRole("link", { name: "Link Other" })).toHaveAttribute(
    "href",
    "/me/linking",
  );
  // The brokerage was spending after all; the money back from the card is income.
  const brokerage = within(rows).getByRole("region", { name: "Check: Example Brokerage" });
  await user.click(within(brokerage).getByRole("button", { name: "Spent" }));
  await user.click(screen.getByRole("button", { name: "Confirm 3" }));
  await waitFor(async () =>
    expect(Object.keys((await db.settings.get(CHECKED))?.value ?? {})).toHaveLength(3),
  );
  expect((await db.entries.get("EXAMPLE BROKERAGE"))?.category_id).toBe("cat-other");
  expect((await db.entries.get("EXAMPLE BROKERAGE 2"))?.category_id).toBe("cat-other");
  expect((await db.merchant_rules.toArray()).map((r) => r.category_id)).toEqual(["cat-other"]);
  expect(await db.entries.get("back")).toMatchObject({
    is_transfer: false,
    transfer_pair_id: null,
    category_id: "cat-refund",
  });
  expect(await db.entries.get("back-card")).toMatchObject({
    is_transfer: true,
    transfer_pair_id: null,
  });
  expect((await db.entries.get("OTHER CARD PAYMENT"))?.category_id).toBe("cat-debt-payoff");
  await waitFor(() =>
    expect(screen.queryByRole("list", { name: "Rows to check" })).not.toBeInTheDocument(),
  );
});

it("never a dead button: with nothing ticked, Confirm says so", async () => {
  await seed();
  installFakeApi({ session: readySession() });
  const user = userEvent.setup();
  renderApp("/money");
  await screen.findByRole("list", { name: "Rows to check" });
  await user.click(screen.getByRole("checkbox", { name: "Select all" }));
  await user.click(screen.getByRole("button", { name: "Confirm" }));
  expect(screen.getByRole("alert")).toHaveTextContent("Tick at least one to confirm.");
});

it("Mortgage names the category and splits the extra to principal, now and later", async () => {
  const db = openDb("u1");
  await seedDefaults(db);
  expect((await db.categories.get("cat-rent"))?.name).toBe("Rent / mortgage");
  await db.accounts.add({
    id: "acct-chk",
    name: "Checking",
    type: "checking",
    created_at: "2026-09-01T00:00:00Z",
  } as never);
  await db.entries.add(row("EXAMPLE HOME LOAN", { amount_cents: 210000, category_id: "cat-rent" }));
  installFakeApi({ session: readySession() });
  const user = userEvent.setup();
  renderApp("/money");
  const rows = await screen.findByRole("list", { name: "Rows to check" });
  const home = within(rows).getByRole("region", { name: "Check: Example Home Loan" });
  expect(within(home).getByRole("button", { name: "Mortgage" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  // Too much: said plainly, nothing saved.
  await user.type(within(home).getByLabelText("Extra to principal (optional)"), "3000");
  await user.click(screen.getByRole("button", { name: "Confirm 1" }));
  expect(screen.getByRole("alert")).toHaveTextContent("Extra to principal: under $2,100.00.");
  const box = within(home).getByLabelText("Extra to principal (optional)");
  await user.clear(box);
  await user.type(box, "100");
  await user.click(screen.getByRole("button", { name: "Confirm 1" }));
  await waitFor(async () => expect((await db.categories.get("cat-rent"))?.name).toBe("Mortgage"));
  await waitFor(async () =>
    expect((await db.entries.get("EXAMPLE HOME LOAN"))?.amount_cents).toBe(200000),
  );
  const part = (await db.entries.toArray()).find((e) => e.split_parent_id === "EXAMPLE HOME LOAN");
  expect(part).toMatchObject({ amount_cents: 10000, category_id: "cat-extra-loans" });
  // Next month's payment from the same lender is split the same way, once.
  const { applyHousingExtras } = await import("../../src/features/money/check.ts");
  await db.entries.add(
    row("next", {
      merchant: "EXAMPLE HOME LOAN",
      clean_description: "EXAMPLE HOME LOAN",
      amount_cents: 210000,
      category_id: "cat-rent",
    }),
  );
  // The open screen splits it as it arrives; running again changes nothing.
  await waitFor(async () => expect((await db.entries.get("next"))?.amount_cents).toBe(200000));
  expect(await applyHousingExtras(db)).toBe(0);
  const parts = (await db.entries.toArray()).filter((e) => e.split_parent_id === "next");
  expect(parts.map((p) => p.amount_cents)).toEqual([10000]);
});

it("a name the person chose is never renamed back", async () => {
  const db = openDb("u1");
  await seedDefaults(db);
  await db.categories.update("cat-rent", { name: "Rent", updated_at: "2026-11-30T00:00:00Z" });
  await seedDefaults(db);
  expect((await db.categories.get("cat-rent"))?.name).toBe("Rent");
});

it("an amount 3× the merchant's usual is asked about once", async () => {
  const { checkRows } = await import("../../src/features/money/check.ts");
  const earlier = ["2026-08-05", "2026-09-05", "2026-10-05"].map((date, i) =>
    row(`h${i}`, {
      merchant: "EXAMPLE SHOP",
      clean_description: "EXAMPLE SHOP",
      date,
      amount_cents: 4000,
    }),
  );
  const big = row("big", {
    merchant: "EXAMPLE SHOP",
    clean_description: "EXAMPLE SHOP",
    date: "2026-11-05",
    amount_cents: 15000,
    category_id: "cat-shopping",
  });
  const small = row("small", {
    merchant: "EXAMPLE SHOP",
    clean_description: "EXAMPLE SHOP",
    date: "2026-11-06",
    amount_cents: 11900,
    category_id: "cat-shopping",
  });
  const found = checkRows([big, small], new Set(), new Map(), {}, earlier);
  expect(found.map((r) => [r.kind, r.entry.id, r.usualCents])).toEqual([["one_off", "big", 4000]]);
  // Answered: not asked again.
  expect(checkRows([big], new Set(), new Map(), { "one_off:big": "looks_right" }, earlier)).toEqual(
    [],
  );
  // 3× but under $100 over the usual (a big shop): not flagged.
  const shop = row("shop", {
    merchant: "EXAMPLE SHOP",
    clean_description: "EXAMPLE SHOP",
    date: "2026-11-07",
    amount_cents: 13900,
    category_id: "cat-shopping",
  });
  expect(checkRows([shop], new Set(), new Map(), {}, earlier)).toEqual([]);
  // Too little history: never a guess.
  expect(checkRows([big], new Set(), new Map(), {}, earlier.slice(0, 1))).toEqual([]);
});

it("First look's Heads up leads with Check after the transfer question", async () => {
  const { pickHeadsUp } = await import("../../src/features/firstlook/useFirstLook.ts");
  const rows = pickHeadsUp({
    checkCount: 3,
    checkMonth: "2026-10",
    check: null,
    flags: [{ category_id: "cat-fun", increase_cents: 5000 }],
    cards: [],
    shown: null,
  });
  expect(rows[0]).toEqual({
    kind: "check",
    label: "3 rows to check",
    count: 3,
    to: "/money?month=2026-10",
  });
  expect(rows[1]?.kind).toBe("usual");
});

it("asks once per card even when each payment carries its own reference", async () => {
  const { checkRows } = await import("../../src/features/money/check.ts");
  const pay = (id: string, ref: string) =>
    row(id, {
      merchant: `EXAMPLE CARD AUTOPAY PAYMENT ••${ref} WEB ID: 0000`,
      clean_description: `EXAMPLE CARD AUTOPAY PAYMENT ••${ref} WEB ID: 0000`,
      category_id: "cat-debt-payoff",
    });
  const found = checkRows(
    [pay("p1", "1111"), pay("p2", "2222"), pay("p3", "3333")],
    new Set(),
    new Map(),
    {},
  );
  expect(found).toHaveLength(1);
  expect(found[0]?.label).toBe("Example Card Autopay Payment");
  // Answered once: none of them is asked again.
  expect(
    checkRows([pay("p4", "4444")], new Set(), new Map(), { [found[0]?.key ?? ""]: "spent" }),
  ).toEqual([]);
});

it("Track it adds the card with its name and usual payment filled in, then stops asking", async () => {
  const db = openDb("u1");
  await seedDefaults(db);
  await db.accounts.add({
    id: "acct-chk",
    name: "Checking",
    type: "checking",
    created_at: "2026-09-01T00:00:00Z",
  } as never);
  const pay = (id: string, cents: number) =>
    row(id, {
      merchant: "EXAMPLE CARD AUTOPAY PAYMENT",
      clean_description: "EXAMPLE CARD AUTOPAY PAYMENT",
      amount_cents: cents,
      category_id: "cat-debt-payoff",
    });
  await db.entries.bulkAdd([pay("p1", 30000), pay("p2", 30000), pay("p3", 30000)]);
  installFakeApi({ session: readySession() });
  const user = userEvent.setup();
  renderApp("/money");
  await user.click(await screen.findByRole("button", { name: "Track Example" }));
  const sheet = await screen.findByRole("dialog", { name: "Track Example" });
  // Paid $900 in the last 90 days: $300 a month, filled in and said.
  expect(within(sheet).getByText("You usually pay $300.00 a month.")).toBeInTheDocument();
  await waitFor(() =>
    expect(within(sheet).getByRole("textbox", { name: "Minimum payment" })).toHaveValue("300.00"),
  );
  await user.type(within(sheet).getByRole("textbox", { name: "Balance" }), "4200");
  await user.type(within(sheet).getByRole("textbox", { name: "APR %" }), "24.99");
  await user.click(within(sheet).getByRole("button", { name: "Add" }));
  await waitFor(async () => expect(await db.debts.count()).toBe(1));
  expect((await db.debts.toArray())[0]).toMatchObject({
    label: "Example",
    kind: "card",
    balance_cents: 420000,
    apr_bps: 2499,
    min_payment_cents: 30000,
    payee: "EXAMPLE CARD AUTOPAY PAYMENT",
  });
  await waitFor(() =>
    expect(screen.queryByRole("list", { name: "Rows to check" })).not.toBeInTheDocument(),
  );
});

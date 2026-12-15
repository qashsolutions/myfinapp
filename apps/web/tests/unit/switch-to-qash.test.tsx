/**
 * Switch to Qash (owner decision, December 8, 2026): another app's export read on this device.
 * Every fixture under tests/fixtures/switch is made up. Expected values are worked out by hand
 * from the fixture rows, never from the code under test.
 */
import { readFileSync } from "node:fs";
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import axe from "axe-core";
import { afterEach, beforeEach, vi } from "vitest";
import { type Entry, openDb, seedDefaults } from "../../src/data/db.ts";
import { parseAmount } from "../../src/engine/bridge.ts";
import { MAX_OWN } from "../../src/features/categories/categories.ts";
import { runSwitch } from "../../src/features/switch/switchImport.ts";
import {
  guessSwitchMapping,
  readRows,
  type SwitchMapping,
} from "../../src/features/switch/switchRead.ts";
import { parseCsv, parseDateCell } from "../../src/importers/csv.ts";
import { HIDE_AMOUNTS_KEY } from "../../src/lib/hideAmounts.ts";
import { freeBilling, installFakeApi, readySession } from "../fakeApi.ts";
import { renderApp } from "../render.tsx";
import { setViewportWidth } from "../setup.ts";

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-10-31T12:00:00"));
});
afterEach(() => {
  vi.useRealTimers();
  try {
    localStorage.removeItem(HIDE_AMOUNTS_KEY);
  } catch {
    // nothing kept
  }
});

const fixture = (name: string) =>
  readFileSync(`${process.cwd()}/tests/fixtures/switch/${name}`, "utf8");
const fileOf = (name: string, text = fixture(name)) => new File([text], name, { type: "text/csv" });

/** The shell's own background reads (tests/unit/import-flow.test.tsx); anything else is a leak. */
const BACKGROUND = new Set([
  "/api/auth/session",
  "/api/notifications/settings",
  "/api/groups",
  "/api/alerts/schedule",
  "/api/billing/entitlements",
]);
const notBackground = (calls: Array<{ method: string; path: string; body?: unknown }>) => {
  for (const c of calls)
    if (c.path === "/api/alerts/schedule")
      expect(JSON.stringify(c.body ?? {})).not.toMatch(/cents|amount|merchant|account|balance/i);
  return calls.filter((c) => !BACKGROUND.has(c.path));
};

type User = ReturnType<typeof userEvent.setup>;

async function start(overrides: Parameters<typeof installFakeApi>[0] = {}) {
  const fake = installFakeApi({ session: readySession(), ...overrides });
  renderApp("/import/switch");
  await screen.findByRole("heading", { level: 1, name: "Switch to Qash" });
  return fake;
}

async function pickFile(user: User, app: string, file: File) {
  await user.click(screen.getByRole("radio", { name: app }));
  await user.upload(screen.getByLabelText(/Choose the export file|\.csv$/), file);
  await screen.findByText(/^\d+ rows?$/);
  await user.click(screen.getByRole("button", { name: "Read file" }));
}

function cardOf(title: string): HTMLElement {
  const t = screen
    .getAllByText(title)
    .find((e) => e.classList.contains("switch-card__title")) as HTMLElement;
  return t.closest(".switch-card") as HTMLElement;
}

async function chooseCategory(user: User, source: string, label: string) {
  await user.selectOptions(within(cardOf(source)).getByRole("combobox"), label);
}

async function toCategories(user: User) {
  await screen.findByRole("heading", { name: "We found these columns" });
  await user.click(screen.getByRole("button", { name: "Looks right" }));
  await screen.findByRole("heading", { name: "Which accounts?" });
  await user.click(screen.getByRole("button", { name: "Next: categories" }));
  await screen.findByRole("heading", { name: "Sort the categories" });
}

async function bringIn(user: User, count: number) {
  await user.click(screen.getByRole("button", { name: `Bring in ${count} entries` }));
  await screen.findByRole("heading", { name: "Here's what came over" }, { timeout: 10_000 });
}

async function entriesOf(label: string): Promise<Entry[]> {
  const db = openDb("u1");
  const account = (await db.accounts.toArray()).find((a) => a.label === label);
  if (!account) throw new Error(`no account ${label}`);
  return (await db.entries.where("account_id").equals(account.id).toArray()).sort((a, b) =>
    a.date < b.date ? -1 : a.date > b.date ? 1 : a.amount_cents - b.amount_cents,
  );
}

const pick = (e: Entry) => ({
  date: e.date,
  cents: e.amount_cents,
  dir: e.direction,
  merchant: e.merchant,
  cat: e.category_id,
  transfer: e.is_transfer,
});

/** Nothing on screen reads NaN, Infinity or undefined. */
function noBrokenNumbers() {
  expect(document.body.textContent).not.toMatch(/NaN|Infinity|undefined/);
}

async function axeClean() {
  const results = await axe.run(document.body, { rules: { "color-contrast": { enabled: false } } });
  expect(results.violations.map((v) => v.id)).toEqual([]);
}

describe("Switch to Qash: YNAB, Monarch and Mint, read on the device", () => {
  it("YNAB: starting balances, transfers, splits, refunds; nothing is sent", {
    timeout: 30_000,
  }, async () => {
    const user = userEvent.setup();
    const fake = await start();
    expect(screen.getByText("Read on this device. Nothing is sent.")).toBeInTheDocument();
    await axeClean();
    await pickFile(user, "YNAB", fileOf("ynab-register.csv"));

    await screen.findByRole("heading", { name: "We found these columns" });
    expect(screen.getByLabelText("Date")).toHaveDisplayValue("Date");
    expect(screen.getByLabelText("Name")).toHaveDisplayValue("Payee");
    expect(screen.getByLabelText("Money out")).toHaveDisplayValue("Outflow");
    expect(screen.getByLabelText("Money in")).toHaveDisplayValue("Inflow");
    expect(screen.getByLabelText("Category")).toHaveDisplayValue("Category");
    expect(screen.getByLabelText("Notes")).toHaveDisplayValue("Memo");
    expect(screen.getByLabelText("Bank text")).toHaveDisplayValue("Not in this file");
    const preview = await screen.findByRole("list", { name: "The first rows as they'll be saved" });
    // The three starting balances are not rows: the first row shown is the grocery run.
    expect(await within(preview).findByText("Maple Grocer, Inc.")).toBeInTheDocument();
    expect(within(preview).getByText("−$84.20")).toBeInTheDocument();
    expect(within(preview).getByText("+$1,850.00")).toBeInTheDocument();
    await axeClean();
    await user.click(screen.getByRole("button", { name: "Looks right" }));

    await screen.findByRole("heading", { name: "Which accounts?" });
    const travel = within(cardOf("Travel Visa"));
    expect(travel.getByText("5 rows")).toBeInTheDocument();
    expect(travel.getByLabelText("Type")).toHaveDisplayValue("Credit card");
    expect(within(cardOf("Rainy Day Savings")).getByLabelText("Type")).toHaveDisplayValue(
      "Savings",
    );
    expect(within(cardOf("Everyday Checking")).getByLabelText("Type")).toHaveDisplayValue(
      "Checking",
    );
    await axeClean();

    await user.click(screen.getByRole("button", { name: "Next: categories" }));
    await screen.findByRole("heading", { name: "Sort the categories" });
    // Groceries is ours already; the rest wait for a choice.
    expect(within(cardOf("Groceries")).getByRole("combobox")).toHaveDisplayValue("Groceries");
    expect(within(cardOf("Flights")).getByRole("combobox")).toHaveDisplayValue("Not sorted");
    await chooseCategory(user, "Dining Out", "Dining");
    await chooseCategory(user, "Flights", "+ New: Flights");
    await chooseCategory(user, "Electric", "cat-utilities");
    await chooseCategory(user, "Ready to Assign", "Paycheck");
    await axeClean();
    await bringIn(user, 12);

    noBrokenNumbers();
    await axeClean();
    expect(screen.getByText("12 entries added. The file wasn't kept.")).toBeInTheDocument();
    const travelReport = within(cardOf("Travel Visa"));
    expect(travelReport.getByText("5 added")).toBeInTheDocument();
    expect(travelReport.getByText("2 split parts, each its own entry")).toBeInTheDocument();
    expect(travelReport.getByText("1 marked as a transfer")).toBeInTheDocument();
    expect(
      within(cardOf("Everyday Checking")).getByText("2 marked as transfers"),
    ).toBeInTheDocument();
    expect(screen.getByText("4 matched to ours")).toBeInTheDocument();
    expect(screen.getByText("1 new one made")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open Money in & out" })).toHaveAttribute(
      "href",
      "/money?view=transactions&month=2026-09",
    );

    const db = openDb("u1");
    const flights = (await db.categories.toArray()).find((c) => c.name === "Flights");
    expect(flights).toMatchObject({ kind: "expense", bucket: "want", is_default: false });
    expect((await entriesOf("Everyday Checking")).map(pick)).toEqual([
      {
        date: "2026-09-03",
        cents: 8420,
        dir: "out",
        merchant: "Maple Grocer, Inc.",
        cat: "cat-groceries",
        transfer: false,
      },
      {
        date: "2026-09-05",
        cents: 185000,
        dir: "in",
        merchant: "Acme Payroll",
        cat: "cat-paycheck",
        transfer: false,
      },
      {
        date: "2026-09-08",
        cents: 20000,
        dir: "out",
        merchant: "Transfer : Rainy Day Savings",
        cat: null,
        transfer: true,
      },
      {
        date: "2026-09-15",
        cents: 12000,
        dir: "out",
        merchant: "Transfer : Travel Visa",
        cat: null,
        transfer: true,
      },
      {
        date: "2026-09-20",
        cents: 9610,
        dir: "out",
        merchant: "City Power",
        cat: "cat-utilities",
        transfer: false,
      },
      {
        date: "2026-09-22",
        cents: 4105,
        dir: "out",
        merchant: "Maple Grocer",
        cat: "cat-groceries",
        transfer: false,
      },
    ]);
    const visa = await entriesOf("Travel Visa");
    expect(visa.map(pick)).toEqual([
      {
        date: "2026-09-10",
        cents: 3500,
        dir: "out",
        merchant: "Skyline Air",
        cat: null,
        transfer: false,
      },
      {
        date: "2026-09-10",
        cents: 31000,
        dir: "out",
        merchant: "Skyline Air",
        cat: flights?.id,
        transfer: false,
      },
      {
        date: "2026-09-12",
        cents: 475,
        dir: "out",
        merchant: "Corner Coffee",
        cat: "cat-dining",
        transfer: false,
      },
      {
        date: "2026-09-14",
        cents: 475,
        dir: "in",
        merchant: "Corner Coffee",
        cat: "cat-dining",
        transfer: false,
      },
      {
        date: "2026-09-15",
        cents: 12000,
        dir: "in",
        merchant: "Transfer : Everyday Checking",
        cat: null,
        transfer: true,
      },
    ]);
    // Split notes lose their "Split (1/2)" prefix; the memo with a comma stays whole.
    expect(visa.map((e) => e.note ?? null)).toEqual(["bag fee", "seat", null, "refund", null]);
    expect((await entriesOf("Everyday Checking"))[0]?.note).toBe("weekly shop, big one");
    // The two sides of each transfer are paired.
    const savings = await entriesOf("Rainy Day Savings");
    expect(savings.map(pick)).toEqual([
      {
        date: "2026-09-08",
        cents: 20000,
        dir: "in",
        merchant: "Transfer : Everyday Checking",
        cat: null,
        transfer: true,
      },
    ]);
    const checking = await entriesOf("Everyday Checking");
    expect(savings[0]?.transfer_pair_id).toBe(checking[2]?.id);
    expect(visa[4]?.transfer_pair_id).toBe(checking[3]?.id);
    // Starting balances are anchors on their day, never entries.
    const anchors = await db.balance_anchors.toArray();
    const label = new Map((await db.accounts.toArray()).map((a) => [a.id, a.label]));
    expect(anchors.map((a) => [label.get(a.account_id), a.as_of, a.balance_cents]).sort()).toEqual([
      ["Everyday Checking", "2026-09-01", 250000],
      ["Rainy Day Savings", "2026-09-01", 100000],
      ["Travel Visa", "2026-09-01", -15000],
    ]);
    const imports = await db.statement_imports.toArray();
    expect(imports).toHaveLength(3);
    expect(imports.every((i) => i.template_key === "switch:ynab")).toBe(true);
    expect(imports.every((i) => i.file_name === "YNAB export · ynab-register.csv")).toBe(true);
    expect(await db.files.count()).toBe(0);
    expect(notBackground(fake.calls)).toEqual([]);
  });

  it("YNAB again: the same file adds nothing", { timeout: 30_000 }, async () => {
    const user = userEvent.setup();
    await start();
    await pickFile(user, "YNAB", fileOf("ynab-register.csv"));
    await toCategories(user);
    await bringIn(user, 12);
    cleanup();
    await start();
    await pickFile(user, "YNAB", fileOf("ynab-register.csv"));
    await screen.findByRole("heading", { name: "We found these columns" });
    await user.click(screen.getByRole("button", { name: "Looks right" }));
    await screen.findByRole("heading", { name: "Which accounts?" });
    // The accounts made last time are picked by name.
    expect(within(cardOf("Travel Visa")).getByRole("combobox")).toHaveDisplayValue("Travel Visa");
    await user.click(screen.getByRole("button", { name: "Next: categories" }));
    await screen.findByRole("heading", { name: "Sort the categories" });
    await bringIn(user, 12);
    expect(screen.getByText("0 entries added. The file wasn't kept.")).toBeInTheDocument();
    expect(
      within(cardOf("Everyday Checking")).getByText("6 already in Qash, skipped"),
    ).toBeInTheDocument();
    const db = openDb("u1");
    expect(await db.entries.count()).toBe(12);
    expect(await db.balance_anchors.count()).toBe(3);
    expect(await db.statement_imports.count()).toBe(3);
    expect(await db.accounts.count()).toBe(4);
  });

  it("Monarch: signed amounts, the bank's text, tags and notes", { timeout: 30_000 }, async () => {
    const user = userEvent.setup();
    const fake = await start();
    await pickFile(user, "Monarch", fileOf("monarch-transactions.csv"));
    await screen.findByRole("heading", { name: "We found these columns" });
    expect(screen.getByLabelText("Name")).toHaveDisplayValue("Merchant");
    expect(screen.getByLabelText("Bank text")).toHaveDisplayValue("Original Statement");
    expect(screen.getByLabelText("Amount")).toHaveDisplayValue("Amount");
    expect(screen.getByLabelText("Tags")).toHaveDisplayValue("Tags");
    expect(screen.getByLabelText("Date format")).toHaveDisplayValue("YYYY-MM-DD");
    await user.click(screen.getByRole("button", { name: "Looks right" }));
    await screen.findByRole("heading", { name: "Which accounts?" });
    expect(within(cardOf("Cashback Card")).getByLabelText("Type")).toHaveDisplayValue(
      "Credit card",
    );
    await user.click(screen.getByRole("button", { name: "Next: categories" }));
    await screen.findByRole("heading", { name: "Sort the categories" });
    await chooseCategory(user, "Paychecks", "Paycheck");
    await chooseCategory(user, "Coffee Shops", "Dining");
    await bringIn(user, 12);
    noBrokenNumbers();

    const joint = await entriesOf("Joint Checking");
    expect(joint.map(pick)).toEqual([
      {
        date: "2026-10-01",
        cents: 240000,
        dir: "in",
        merchant: "Acme Payroll",
        cat: "cat-paycheck",
        transfer: false,
      },
      {
        date: "2026-10-04",
        cents: 30000,
        dir: "out",
        merchant: "Credit Card Payment",
        cat: null,
        transfer: true,
      },
      {
        date: "2026-10-10",
        cents: 4500,
        dir: "out",
        merchant: "City Water",
        cat: null,
        transfer: false,
      },
      {
        date: "2026-10-12",
        cents: 2900,
        dir: "out",
        merchant: "Bright Gym",
        cat: null,
        transfer: false,
      },
      {
        date: "2026-10-15",
        cents: 240000,
        dir: "in",
        merchant: "Acme Payroll",
        cat: "cat-paycheck",
        transfer: false,
      },
      {
        date: "2026-10-20",
        cents: 50000,
        dir: "out",
        merchant: "Transfer",
        cat: null,
        transfer: true,
      },
    ]);
    // The bank's own text is kept, with the long number masked.
    expect(joint[0]?.raw_description).toBe("ACME PAYROLL DIRECT DEP ••6789");
    const card = await entriesOf("Cashback Card");
    expect(card.map(pick)).toEqual([
      {
        date: "2026-10-02",
        cents: 7643,
        dir: "out",
        merchant: "Maple Grocer",
        cat: "cat-groceries",
        transfer: false,
      },
      {
        date: "2026-10-03",
        cents: 525,
        dir: "out",
        merchant: "Corner Coffee",
        cat: "cat-dining",
        transfer: false,
      },
      {
        date: "2026-10-04",
        cents: 30000,
        dir: "in",
        merchant: "Credit Card Payment",
        cat: null,
        transfer: true,
      },
      {
        date: "2026-10-06",
        cents: 1599,
        dir: "out",
        merchant: "Streamly",
        cat: null,
        transfer: false,
      },
      {
        date: "2026-10-08",
        cents: 410,
        dir: "in",
        merchant: "Maple Grocer",
        cat: "cat-groceries",
        transfer: false,
      },
      {
        date: "2026-10-18",
        cents: 6280,
        dir: "out",
        merchant: "Pine Hardware",
        cat: null,
        transfer: false,
      },
    ]);
    expect(card.map((e) => [e.tags ?? [], e.note ?? null])).toEqual([
      [["Home", "Food"], "family, weekly"],
      [[], null],
      [[], null],
      [["Subscriptions"], null],
      [["Food"], "returned milk"],
      // A spreadsheet formula stays plain text.
      [[], "=SUM(A1:A9)"],
    ]);
    expect(card[2]?.transfer_pair_id).toBe(joint[1]?.id);
    expect(notBackground(fake.calls)).toEqual([]);
  });

  it("Mint: positive amounts with debit or credit, labels and notes", {
    timeout: 30_000,
  }, async () => {
    const user = userEvent.setup();
    const fake = await start();
    await pickFile(user, "Mint", fileOf("mint-transactions.csv"));
    await screen.findByRole("heading", { name: "We found these columns" });
    expect(screen.getByLabelText("Name")).toHaveDisplayValue("Description");
    expect(screen.getByLabelText("Bank text")).toHaveDisplayValue("Original Description");
    expect(screen.getByLabelText("Debit or credit")).toHaveDisplayValue("Transaction Type");
    expect(screen.getByLabelText("Account")).toHaveDisplayValue("Account Name");
    expect(screen.getByLabelText("Tags")).toHaveDisplayValue("Labels");
    await user.click(screen.getByRole("button", { name: "Looks right" }));
    await screen.findByRole("heading", { name: "Which accounts?" });
    await user.click(screen.getByRole("button", { name: "Next: categories" }));
    await screen.findByRole("heading", { name: "Sort the categories" });
    await bringIn(user, 10);

    expect((await entriesOf("Blue Checking")).map(pick)).toEqual([
      {
        date: "2024-01-05",
        cents: 5210,
        dir: "out",
        merchant: "Maple Grocer",
        cat: "cat-groceries",
        transfer: false,
      },
      {
        date: "2024-01-06",
        cents: 120000,
        dir: "in",
        merchant: "Acme Payroll",
        cat: "cat-paycheck",
        transfer: false,
      },
      {
        date: "2024-01-09",
        cents: 25000,
        dir: "out",
        merchant: "Rewards Card Payment",
        cat: null,
        transfer: true,
      },
      {
        date: "2024-01-20",
        cents: 8800,
        dir: "out",
        merchant: "City Power",
        cat: null,
        transfer: false,
      },
      {
        date: "2024-01-22",
        cents: 2900,
        dir: "out",
        merchant: "Bright Gym",
        cat: null,
        transfer: false,
      },
      {
        date: "2024-01-25",
        cents: 42,
        dir: "in",
        merchant: "Interest",
        cat: null,
        transfer: false,
      },
    ]);
    const card = await entriesOf("Rewards Credit Card");
    expect(card.map(pick)).toEqual([
      {
        date: "2024-01-08",
        cents: 350,
        dir: "out",
        merchant: "Corner Coffee",
        cat: null,
        transfer: false,
      },
      {
        date: "2024-01-09",
        cents: 25000,
        dir: "in",
        merchant: "Credit Card Payment",
        cat: null,
        transfer: true,
      },
      {
        date: "2024-01-12",
        cents: 1599,
        dir: "out",
        merchant: "Streamly",
        cat: null,
        transfer: false,
      },
      {
        date: "2024-01-15",
        cents: 2000,
        dir: "in",
        merchant: "Pine Hardware",
        cat: null,
        // Money in on a card the card never paid that store: taken as paying the card and asked
        // about in Check (invariant 143).
        transfer: true,
      },
    ]);
    expect(card[0]?.tags).toEqual(["Work"]);
    expect(card[3]?.note).toBe("returned");
    const city = (await entriesOf("Blue Checking"))[3];
    expect([city?.tags, city?.note]).toEqual([["Bills"], "autopay"]);
    expect(notBackground(fake.calls)).toEqual([]);
  });

  it("a remapped column is used, and a missing one is named", { timeout: 30_000 }, async () => {
    const user = userEvent.setup();
    await start();
    await pickFile(user, "Monarch", fileOf("monarch-transactions.csv"));
    await screen.findByRole("heading", { name: "We found these columns" });
    // The name from the bank's text instead of Monarch's clean one.
    await user.selectOptions(screen.getByLabelText("Name"), "Original Statement");
    const preview = screen.getByRole("list", { name: "The first rows as they'll be saved" });
    expect(await within(preview).findByText("MAPLE GROCER #42")).toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText("Date"), "Not in this file");
    await user.click(screen.getByRole("button", { name: "Looks right" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Pick the Date column.");
    expect(screen.getByLabelText("Date")).toHaveFocus();
    await user.selectOptions(screen.getByLabelText("Date"), "Date");
    expect(screen.queryByRole("alert")).toBeNull();
    await user.selectOptions(screen.getByLabelText("Amount"), "Not in this file");
    await user.click(screen.getByRole("button", { name: "Looks right" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Pick Amount, or Money out and in.");
    await user.selectOptions(screen.getByLabelText("Amount"), "Amount");
    await user.click(screen.getByRole("button", { name: "Looks right" }));
    await screen.findByRole("heading", { name: "Which accounts?" });
    await user.click(screen.getByRole("button", { name: "Next: categories" }));
    await screen.findByRole("heading", { name: "Sort the categories" });
    await bringIn(user, 12);
    expect((await entriesOf("Cashback Card"))[0]?.merchant).toBe("MAPLE GROCER #42");
  });

  it("never a dead button: Read file says what's missing", async () => {
    const user = userEvent.setup();
    await start();
    await user.click(screen.getByRole("button", { name: "Read file" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Pick the app first.");
    await user.click(screen.getByRole("radio", { name: "Monarch" }));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByRole("list", { name: "Get your Monarch file" })).toHaveTextContent(
      "Choose Download transactions.",
    );
    await user.click(screen.getByRole("button", { name: "Read file" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Choose the export file first.");
    expect(screen.getByLabelText(/Choose the export file/)).toHaveFocus();
    // Other app: the general import.
    await user.click(screen.getByRole("radio", { name: "Other app" }));
    expect(screen.getByRole("link", { name: "Open the general import" })).toHaveAttribute(
      "href",
      "/import",
    );
  });

  it("is reached from the import screen", async () => {
    const user = userEvent.setup();
    installFakeApi({ session: readySession() });
    renderApp("/import");
    await screen.findByRole("heading", { level: 1, name: "Import a statement" });
    await user.click(screen.getByRole("link", { name: "Coming from another app?" }));
    expect(
      await screen.findByRole("heading", { level: 1, name: "Switch to Qash" }),
    ).toBeInTheDocument();
  });

  it("plan limit: the Free plan reads one account", { timeout: 30_000 }, async () => {
    const user = userEvent.setup();
    await start({ billing: freeBilling() });
    await pickFile(user, "YNAB", fileOf("ynab-register.csv"));
    await screen.findByRole("heading", { name: "We found these columns" });
    await user.click(screen.getByRole("button", { name: "Looks right" }));
    await screen.findByRole("heading", { name: "Which accounts?" });
    expect(await screen.findByRole("status", { name: "Plan limit" })).toHaveTextContent(
      "Your plan reads 1 account.",
    );
    await user.click(screen.getByRole("button", { name: "Next: categories" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Your plan reads fewer accounts.");
    await user.selectOptions(
      within(cardOf("Rainy Day Savings")).getByLabelText("Goes into"),
      "Leave it out",
    );
    await user.selectOptions(
      within(cardOf("Travel Visa")).getByLabelText("Goes into"),
      "Leave it out",
    );
    expect(screen.queryByRole("status", { name: "Plan limit" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Next: categories" }));
    await screen.findByRole("heading", { name: "Sort the categories" });
    await bringIn(user, 6);
    expect(screen.getByText("6 with an account you left out")).toBeInTheDocument();
    expect(await openDb("u1").entries.count()).toBe(6);
  });

  it("your own categories stop at the cap, and say so", { timeout: 30_000 }, async () => {
    const user = userEvent.setup();
    const db = openDb("u1");
    await seedDefaults(db);
    const now = new Date().toISOString();
    await db.categories.bulkAdd(
      Array.from({ length: MAX_OWN - 1 }, (_, i) => ({
        id: `own-${i}`,
        name: `Own ${i}`,
        kind: "expense" as const,
        bucket: "want" as const,
        is_default: false,
        sort: 500 + i,
        updated_at: now,
      })),
    );
    await start();
    await pickFile(user, "Monarch", fileOf("monarch-transactions.csv"));
    await toCategories(user);
    await chooseCategory(user, "Water", "+ New: Water");
    await chooseCategory(user, "Fitness", "+ New: Fitness");
    expect(
      screen.getByText(`You can have ${MAX_OWN} of your own. This adds 2.`),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Bring in 12 entries" }));
    expect(screen.getByRole("alert")).toHaveTextContent(
      `You can have ${MAX_OWN} of your own. Pick ours for 1.`,
    );
    await chooseCategory(user, "Fitness", "Fun");
    await bringIn(user, 12);
    expect((await db.categories.toArray()).filter((c) => !c.is_default)).toHaveLength(MAX_OWN);
  });

  it("use suggestions for all", { timeout: 30_000 }, async () => {
    const user = userEvent.setup();
    await start();
    await pickFile(user, "Monarch", fileOf("monarch-transactions.csv"));
    await toCategories(user);
    const before = screen.getAllByRole("combobox").map((s) => (s as HTMLSelectElement).value);
    const suggested = screen.queryAllByText(/Suggested:/).length;
    await user.click(screen.getByRole("button", { name: "Use suggestions for all" }));
    const after = screen.getAllByRole("combobox").map((s) => (s as HTMLSelectElement).value);
    expect(after.filter((v, i) => v !== before[i])).toHaveLength(suggested);
    expect(suggested).toBeGreaterThan(0);
    expect(screen.queryByRole("button", { name: "Use suggestions for all" })).toBeNull();
  });

  it("the wrong app: says so, and reads it as the right one", { timeout: 30_000 }, async () => {
    const user = userEvent.setup();
    await start();
    await pickFile(user, "YNAB", fileOf("monarch-transactions.csv"));
    const box = (
      await screen.findByText(/columns\.|file\.$/, { selector: ".switch-mismatch p" })
    ).closest(".switch-mismatch") as HTMLElement;
    expect(box).toHaveTextContent("This looks like a Monarch file.");
    expect(within(box).getByRole("link", { name: "Use the general import" })).toHaveAttribute(
      "href",
      "/import",
    );
    await user.click(within(box).getByRole("button", { name: "Read it as Monarch" }));
    await screen.findByRole("heading", { name: "We found these columns" });
    expect(screen.getByLabelText("Name")).toHaveDisplayValue("Merchant");
  });

  it("a file no app wrote: offers the general import", async () => {
    const user = userEvent.setup();
    await start();
    await pickFile(
      user,
      "Mint",
      fileOf("x.csv", "Posting Date,Details,Value\n10/01/2026,Thing,5.00\n"),
    );
    const box = (
      await screen.findByText(/columns\.|file\.$/, { selector: ".switch-mismatch p" })
    ).closest(".switch-mismatch") as HTMLElement;
    expect(box).toHaveTextContent("These aren't Mint's columns.");
    expect(
      within(box).getByRole("button", { name: "Match the columns myself" }),
    ).toBeInTheDocument();
  });
});

describe("Switch to Qash: files that try to break it", () => {
  async function refused(name: string, text: string | Uint8Array<ArrayBuffer>, message: string) {
    const user = userEvent.setup();
    await start();
    await user.click(screen.getByRole("radio", { name: "YNAB" }));
    await user.upload(
      screen.getByLabelText(/Choose the export file/),
      new File([text], name, { type: "text/csv" }),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(message);
    expect(await openDb("u1").entries.count()).toBe(0);
  }

  it("an empty file", async () => {
    await refused("empty.csv", "", "This file is empty.");
  });
  it("a header and no rows", async () => {
    await refused("head.csv", "﻿Account,Date,Payee,Outflow,Inflow\r\n", "This file has no rows.");
  });
  it("a zip or a picture", async () => {
    await refused(
      "budget.zip",
      new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x14, 0, 0, 0, 0x08, 0]),
      "This isn't a CSV file.",
    );
    cleanup();
    await refused(
      "photo.csv",
      new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46]),
      "This isn't a CSV file.",
    );
  });
  it("comma-decimal amounts: not US dollars", async () => {
    const user = userEvent.setup();
    await start();
    const tsv = [
      "Account\tFlag\tDate\tPayee\tCategory\tMemo\tOutflow\tInflow",
      "Giro\t\t03.09.2026\tBäckerei\tFood\t\t12,50 €\t0,00 €",
      "Giro\t\t04.09.2026\tMiete\tRent\t\t1.234,56 €\t0,00 €",
    ].join("\n");
    await pickFile(user, "YNAB", fileOf("ynab.tsv", tsv));
    expect(await screen.findByRole("alert")).toHaveTextContent("This file isn't in US dollars.");
  });

  it("bad dates and odd amounts are skipped and counted", { timeout: 30_000 }, async () => {
    const MAX = "90071992547409.91"; // 2^53 − 1 cents
    const csv = [
      "Date,Merchant,Category,Account,Original Statement,Notes,Amount,Tags",
      "02/30/2026,Leap Shop,Shopping,Everyday,LEAP,,-1.00,",
      "2026-13-01,Month Shop,Shopping,Everyday,MONTH,,-2.00,",
      "2026-10-01,Zero Shop,Shopping,Everyday,ZERO,,$-0.00,",
      "2026-10-02,Paren Shop,Shopping,Everyday,PAREN,,(12.34),",
      '2026-10-03,Euro Shop,Shopping,Everyday,EURO,,"1.234,56",',
      `2026-10-04,Big Shop,Shopping,Everyday,BIG,,${MAX},`,
      "2026-10-05,Too Big,Shopping,Everyday,TOOBIG,,90071992547409.92,",
      `2026-10-06,${"🧾".repeat(3)} مقهى ${"Long".repeat(60)},Shopping,Everyday,EMOJI,,-3.00,`,
      '2026-10-07,"=HYPERLINK(""x"")",Shopping,Everyday,=CMD,@SUM(1),-4.00,',
    ].join("\n");
    const user = userEvent.setup();
    await start();
    await pickFile(user, "Monarch", fileOf("odd.csv", csv));
    await screen.findByRole("heading", { name: "We found these columns" });
    await user.click(screen.getByRole("button", { name: "Looks right" }));
    await screen.findByRole("heading", { name: "Which accounts?" });
    await user.click(screen.getByRole("button", { name: "Next: categories" }));
    await screen.findByRole("heading", { name: "Sort the categories" });
    await user.click(screen.getByRole("button", { name: "Bring in 4 entries" }));
    await screen.findByRole("heading", { name: "Here's what came over" }, { timeout: 10_000 });
    noBrokenNumbers();
    expect(screen.getByText("2 with a date we can't read")).toBeInTheDocument();
    expect(screen.getByText("2 with an amount we can't read")).toBeInTheDocument();
    expect(screen.getByText("1 with no amount")).toBeInTheDocument();
    const rows = (await entriesOf("Everyday")).map((e) => [e.date, e.amount_cents, e.direction]);
    expect(rows).toEqual([
      ["2026-10-02", 1234, "out"],
      ["2026-10-04", 9007199254740991, "in"],
      ["2026-10-06", 300, "out"],
      ["2026-10-07", 400, "out"],
    ]);
    const injected = (await entriesOf("Everyday"))[3];
    expect(injected?.merchant).toBe('=HYPERLINK("x")');
    expect(injected?.raw_description).toBe("=CMD");
    expect(injected?.note).toBe("@SUM(1)");
  });

  it("a duplicated header row and a hundred categories", { timeout: 60_000 }, async () => {
    const header = "Date,Merchant,Category,Account,Original Statement,Notes,Amount,Tags";
    const lines = [header, header];
    for (let i = 0; i < 100; i++)
      lines.push(
        `2026-10-${String((i % 28) + 1).padStart(2, "0")},Shop ${i},Kind ${i},Everyday,SHOP ${i},,-${i + 1}.00,`,
      );
    const user = userEvent.setup();
    await start();
    await pickFile(user, "Monarch", fileOf("many.csv", lines.join("\n")));
    await toCategories(user);
    expect(screen.getAllByRole("combobox")).toHaveLength(100);
    await bringIn(user, 100);
    // The repeated header is a row whose date isn't a date.
    expect(screen.getByText("1 with a date we can't read")).toBeInTheDocument();
    expect(await openDb("u1").entries.count()).toBe(100);
  });

  it("Hide amounts, and phone and computer widths", { timeout: 30_000 }, async () => {
    localStorage.setItem(HIDE_AMOUNTS_KEY, "1");
    setViewportWidth(320);
    const user = userEvent.setup();
    await start();
    await pickFile(user, "YNAB", fileOf("ynab-register.csv"));
    const preview = await screen.findByRole("list", { name: "The first rows as they'll be saved" });
    await within(preview).findByText("Maple Grocer, Inc.");
    expect(preview.textContent).toContain("$•••");
    expect(preview.textContent).not.toMatch(/\$\d/);
    noBrokenNumbers();
    cleanup();
    setViewportWidth(1400);
    await start();
    await pickFile(user, "YNAB", fileOf("ynab-register.csv"));
    await screen.findByRole("heading", { name: "We found these columns" });
    await axeClean();
    noBrokenNumbers();
  });
});

describe("Switch to Qash: the pipeline", () => {
  async function readFixture(name: string, source: "ynab" | "monarch" | "mint") {
    const table = parseCsv(fixture(name));
    const mapping: SwitchMapping = guessSwitchMapping(table);
    return readRows(table, mapping, source, parseAmount);
  }

  it("an ISO date is a real calendar day (every CSV, not only switches)", () => {
    expect(parseDateCell("2026-13-01", "YMD")).toBeNull();
    expect(parseDateCell("2026-02-30", "MDY")).toBeNull();
    expect(parseDateCell("2026-00-10", "YMD")).toBeNull();
    expect(parseDateCell("2028-02-29", "YMD")).toBe("2028-02-29");
    expect(parseDateCell("2026-10-08T00:00:00", "MDY")).toBe("2026-10-08");
  });

  it("reads YNAB's starting balances apart from its rows", async () => {
    const read = await readFixture("ynab-register.csv", "ynab");
    expect(read.rows).toHaveLength(12);
    expect(read.starts).toEqual([
      { account: "Everyday Checking", date: "2026-09-01", cents: 250000 },
      { account: "Rainy Day Savings", date: "2026-09-01", cents: 100000 },
      { account: "Travel Visa", date: "2026-09-01", cents: -15000 },
    ]);
    expect(read.rows.filter((r) => r.split).map((r) => r.note)).toEqual(["seat", "bag fee"]);
    expect(read.rows.filter((r) => r.transfer)).toHaveLength(4);
  });

  it("ten thousand rows in reasonable time, and again adds nothing", {
    timeout: 120_000,
  }, async () => {
    const header = "Date,Merchant,Category,Account,Original Statement,Notes,Amount,Tags";
    const lines = [header];
    for (let i = 0; i < 10_000; i++) {
      const day = String((i % 28) + 1).padStart(2, "0");
      const month = String((Math.floor(i / 28) % 12) + 1).padStart(2, "0");
      lines.push(
        `2025-${month}-${day},Shop ${i % 50},Groceries,Everyday,SHOP ${i},,-${(i % 900) + 1}.25,`,
      );
    }
    const db = openDb("u1");
    await seedDefaults(db);
    const table = parseCsv(lines.join("\n"));
    const started = performance.now();
    const read = await readRows(table, guessSwitchMapping(table), "monarch", parseAmount);
    const run = () =>
      runSwitch(db, {
        source: "monarch",
        read,
        accounts: new Map([["Everyday", { kind: "new", label: "Everyday", type: "checking" }]]),
        categories: new Map([["Groceries", "cat-groceries"]]),
        file: null,
        fileSha: null,
        keepFile: false,
      });
    const first = await run();
    const seconds = (performance.now() - started) / 1000;
    expect(first.added).toBe(10_000);
    expect(seconds).toBeLessThan(60);
    const account = (await db.accounts.toArray()).find((a) => a.label === "Everyday");
    const again = await runSwitch(db, {
      source: "monarch",
      read,
      accounts: new Map([["Everyday", { kind: "existing", id: account?.id as string }]]),
      categories: new Map([["Groceries", "cat-groceries"]]),
      file: null,
      fileSha: null,
      keepFile: false,
    });
    expect(again.added).toBe(0);
    expect(again.accounts[0]?.already).toBe(10_000);
    expect(await db.entries.count()).toBe(10_000);
  });

  it("history a bank link already brought is never added twice", async () => {
    const db = openDb("u1");
    await seedDefaults(db);
    const now = new Date().toISOString();
    await db.accounts.add({
      id: "acct-joint",
      label: "Joint Checking",
      type: "checking",
      last4: "5521",
      institution: null,
      currency: "USD",
      created_at: now,
      linked: { connection_id: "bc1", account_id: "plaid-1" },
    });
    await db.entries.add({
      id: "lnk-1",
      date: "2026-10-10",
      amount_cents: 4500,
      direction: "out",
      merchant: "CITY WATER",
      clean_description: "CITY WATER",
      raw_description: "CITY WATER",
      category_id: null,
      account_id: "acct-joint",
      source: "linked",
      receipt_id: null,
      import_id: null,
      provider_txn_id: "txn-1",
      is_transfer: false,
      transfer_pair_id: null,
      split_parent_id: null,
      is_recurring: false,
      created_at: now,
      updated_at: now,
    });
    const read = await readFixture("monarch-transactions.csv", "monarch");
    const report = await runSwitch(db, {
      source: "monarch",
      read,
      accounts: new Map([
        ["Joint Checking", { kind: "existing", id: "acct-joint" }],
        ["Cashback Card", { kind: "skip" }],
      ]),
      categories: new Map(),
      file: null,
      fileSha: null,
      keepFile: false,
    });
    // Joint Checking's rows from Oct 10 on (water, gym, pay, transfer) are the bank's to bring.
    expect(report.accounts[0]).toMatchObject({ added: 2, linked: 4, already: 0 });
    expect(report.skipped.left_out).toBe(6);
    expect(await db.entries.where("account_id").equals("acct-joint").count()).toBe(3);
  });

  it("keeps the file only when asked, once", async () => {
    const db = openDb("u1");
    await seedDefaults(db);
    const read = await readFixture("monarch-transactions.csv", "monarch");
    const report = await runSwitch(db, {
      source: "monarch",
      read,
      accounts: new Map([
        ["Joint Checking", { kind: "new", label: "Joint Checking", type: "checking" }],
        ["Cashback Card", { kind: "new", label: "Cashback Card", type: "credit_card" }],
      ]),
      categories: new Map(),
      file: fileOf("monarch-transactions.csv"),
      fileSha: null,
      keepFile: true,
    });
    expect(report.keptFile).toBe(true);
    expect(await db.files.count()).toBe(1);
    await waitFor(async () => expect(await db.statement_imports.count()).toBe(2));
  });
});

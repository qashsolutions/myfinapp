/**
 * "Anything missing?" (owner request, December 9, 2026; spec of the same name): one question per
 * kind of account or thing owned, asked once and remembered. Detection from each data source,
 * the answers and when a "Not now" asks again, the ways to add one, the goal check-in card,
 * Connections' row, search, axe, and the destructive cases. Made-up names and amounts only.
 */
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import axe from "axe-core";
import {
  type Account,
  type Debt,
  type Goal,
  type NetWorthItem,
  openDb,
} from "../../src/data/db.ts";
import {
  ACCOUNTS_CHECK_SETTING,
  CHECK_KINDS,
  type CheckKind,
  detectKinds,
  kindStatus,
  readAnswers,
} from "../../src/features/accountscheck/accountsCheck.ts";
import { FREE_ENTITLEMENTS, resetEntitlements } from "../../src/features/billing/entitlements.ts";
import { createGoal } from "../../src/features/goals/useGoals.ts";
import { type SearchContext, search } from "../../src/features/search/searchEngine.ts";
import { setAmountsHidden } from "../../src/lib/hideAmounts.ts";
import { fakeEntitlements, installFakeApi, privateBilling, readySession } from "../fakeApi.ts";
import { renderApp } from "../render.tsx";
import { setSystemDark, setViewportWidth } from "../setup.ts";

const DEC_3 = new Date("2026-12-03T12:00:00");
const STAMP = "2026-11-01T12:00:00.000Z";
const connected = () => ({ ...privateBilling(), plan: "connected" as const });

function account(id: string, type: Account["type"], over: Partial<Account> = {}): Account {
  return {
    id,
    label: `Made-up ${id}`,
    type,
    last4: null,
    institution: null,
    currency: "USD",
    created_at: STAMP,
    ...over,
  };
}

function debt(id: string, label: string, over: Partial<Debt> = {}): Debt {
  return {
    id,
    label,
    balance_cents: 120000,
    apr_bps: 1999,
    min_payment_cents: 3500,
    created_at: STAMP,
    updated_at: STAMP,
    ...over,
  };
}

function item(id: string, kind: "asset" | "debt", group: string, over: Partial<NetWorthItem> = {}) {
  return {
    id,
    kind,
    group,
    label: `Made-up ${id}`,
    value_cents: 250000,
    source: "manual",
    ref_id: null,
    included: true,
    created_at: STAMP,
    updated_at: STAMP,
    ...over,
  } as NetWorthItem;
}

const none = (): { accounts: Account[]; debts: Debt[]; items: NetWorthItem[] } => ({
  accounts: [],
  debts: [],
  items: [],
});

async function answers(value: unknown) {
  await openDb("u1").settings.put({
    key: ACCOUNTS_CHECK_SETTING,
    value,
    updated_at: "2026-12-01T00:00:00Z",
  });
}

async function saved(): Promise<Record<string, { value: string; at: string }>> {
  return ((await openDb("u1").settings.get(ACCOUNTS_CHECK_SETTING))?.value ?? {}) as Record<
    string,
    { value: string; at: string }
  >;
}

/** Everything present: one of every kind on this device. */
async function seedEverything() {
  const db = openDb("u1");
  await db.accounts.bulkAdd([
    account("chk", "checking"),
    account("sav", "savings"),
    account("card", "credit_card"),
  ]);
  await db.net_worth_items.bulkAdd([
    item("inv", "asset", "investments"),
    item("ret", "asset", "retirement"),
    item("car", "asset", "vehicle"),
    item("mort", "debt", "mortgage"),
    item("stu", "debt", "student_loan"),
  ]);
}

async function open(path = "/accounts-check", api = installFakeApi({ session: readySession() })) {
  const view = renderApp(path);
  await screen.findByRole("navigation", { name: "Primary" });
  return { view, api };
}

async function rowOf(label: string): Promise<HTMLElement> {
  const list = await screen.findByRole("list", { name: "Every kind" });
  const name = await within(list).findByText(label, { selector: ".acheck__name" });
  return name.closest("li") as HTMLElement;
}

async function summary() {
  return screen.findByRole("region", { name: "Your accounts" });
}

/** Nothing on screen, in text or attributes, reads NaN, Infinity or undefined. */
function noBadNumbers() {
  const bad = /NaN|Infinity|undefined/;
  expect(document.body.textContent ?? "").not.toMatch(bad);
  for (const el of document.body.querySelectorAll("*"))
    for (const a of el.attributes) expect(`${a.name}=${a.value}`).not.toMatch(bad);
}

async function noAxe() {
  const results = await axe.run(document.body, {
    rules: { "color-contrast": { enabled: false } },
  });
  expect(results.violations.map((v) => `${v.id}: ${v.nodes.length}`)).toEqual([]);
}

describe("detectKinds: what this device already has", () => {
  const has = (facts: ReturnType<typeof none>) => [...detectKinds(facts)].sort();

  it("accounts by type, linked ones too; a Cash account is none of the kinds", () => {
    expect(has({ ...none(), accounts: [account("c", "cash")] })).toEqual([]);
    expect(
      has({
        ...none(),
        accounts: [
          account("a", "checking", { linked: { connection_id: "bc1", account_id: "p1" } }),
          account("b", "savings"),
          account("c", "credit_card"),
        ],
      }),
    ).toEqual(["checking", "credit_card", "savings"]);
  });

  it("Debt payoff debts: words in the name, the person's card kind, a linked loan's kind", () => {
    const k = (d: Debt) => has({ ...none(), debts: [d] });
    expect(k(debt("d1", "Made-up Visa"))).toEqual(["credit_card"]);
    expect(k(debt("d2", "Wombat", { kind: "card" }))).toEqual(["credit_card"]);
    expect(k(debt("d3", "Home mortgage"))).toEqual(["home_car_loan"]);
    expect(k(debt("d4", "Car payment"))).toEqual(["home_car_loan"]);
    expect(k(debt("d5", "Wombat", { loan_kind: "auto" }))).toEqual(["home_car_loan"]);
    expect(k(debt("d6", "Wombat", { loan_kind: "student" }))).toEqual(["other_loans"]);
    expect(k(debt("d7", "Student loan"))).toEqual(["other_loans"]);
    expect(k(debt("d8", "Family IOU"))).toEqual(["other_loans"]);
  });

  it("a debt's kind picked on Net worth wins over its name", () => {
    expect(
      has({
        ...none(),
        debts: [debt("d1", "Wombat")],
        items: [item("pick", "debt", "mortgage", { source: "debt", ref_id: "d1" })],
      }),
    ).toEqual(["home_car_loan"]);
  });

  it("Net worth items by group: typed, from a document, or from a linked bank", () => {
    const k = (i: NetWorthItem) => has({ ...none(), items: [i] });
    expect(k(item("a", "asset", "cash"))).toEqual(["checking"]);
    expect(k(item("b", "asset", "savings"))).toEqual(["savings"]);
    expect(k(item("c", "asset", "investments", { origin: "document" }))).toEqual(["investments"]);
    expect(
      k(
        item("d", "asset", "retirement", {
          origin: "linked",
          linked: { connection_id: "x", account_id: "y" },
        }),
      ),
    ).toEqual(["retirement"]);
    expect(k(item("e", "asset", "property"))).toEqual(["things_owned"]);
    expect(k(item("f", "asset", "vehicle"))).toEqual(["things_owned"]);
    expect(k(item("g", "asset", "other_asset", { own_kind: "Pension" }))).toEqual(["things_owned"]);
    expect(k(item("h", "debt", "card"))).toEqual(["credit_card"]);
    expect(k(item("i", "debt", "auto_loan"))).toEqual(["home_car_loan"]);
    expect(k(item("j", "debt", "personal_loan"))).toEqual(["other_loans"]);
    // An account's Include choice is not a value of its own; a junk group is nothing
    expect(k(item("k", "asset", "savings", { source: "account", ref_id: "z" }))).toEqual([]);
    expect(k(item("l", "asset", "made-up-group"))).toEqual([]);
  });
});

describe("answers: healed, and when Not now asks again", () => {
  it("junk saved values are dropped, good ones kept", () => {
    expect(readAnswers("garbage")).toEqual({});
    expect(readAnswers([1, 2])).toEqual({});
    expect(readAnswers(null)).toEqual({});
    expect(
      readAnswers({
        savings: { value: "none", at: "2026-12-01" },
        checking: { value: "maybe", at: "2026-12-01" },
        retirement: { value: "later", at: "not-a-date" },
        investments: { value: "later", at: "2026-02-30" },
        yacht: { value: "none", at: "2026-12-01" },
        credit_card: "none",
        other_loans: { value: "added", at: "2026-11-30" },
      }),
    ).toEqual({
      savings: { value: "none", at: "2026-12-01" },
      other_loans: { value: "added", at: "2026-11-30" },
    });
  });

  it("Not now rests until the next check-in period, never the same day", () => {
    const later = { retirement: { value: "later" as const, at: "2026-12-03" } };
    const s = (start: string | null, today: string) =>
      kindStatus("retirement", new Set(), later, start, today);
    expect(s("2026-12-01", "2026-12-03")).toBe("later");
    expect(s("2026-12-01", "2026-12-31")).toBe("later");
    expect(s("2027-01-01", "2027-01-01")).toBe("ask");
    expect(s("2026-12-03", "2026-12-03")).toBe("later");
    expect(s(null, "2027-06-01")).toBe("later");
  });

  it("found data always reads Added; a saved Added without data asks again", () => {
    const a = { savings: { value: "added" as const, at: "2026-12-01" } };
    expect(kindStatus("savings", new Set<CheckKind>(["savings"]), {}, null, "2026-12-03")).toBe(
      "added",
    );
    expect(kindStatus("savings", new Set(), a, "2026-12-01", "2026-12-03")).toBe("ask");
  });
});

describe("Anything missing? screen", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(DEC_3);
    resetEntitlements();
  });
  afterEach(() => {
    vi.useRealTimers();
    setAmountsHidden(false);
    setSystemDark(false);
    setViewportWidth(390);
  });

  it("a new device: Missing, 8 to look at, every kind asked", async () => {
    await open();
    expect(
      await screen.findByRole("heading", { level: 1, name: "Anything missing?" }),
    ).toBeTruthy();
    const card = await summary();
    expect(within(card).getByText("Missing")).toHaveClass("word--warn");
    expect(card).toHaveTextContent("8 to look at");
    for (const k of CHECK_KINDS) {
      const row = await rowOf(k.label);
      expect(row).toHaveTextContent("Not added yet.");
      expect(within(row).getByRole("button", { name: "Add it" })).toBeTruthy();
      expect(within(row).getByRole("button", { name: "I don't have one" })).toBeTruthy();
      expect(within(row).getByRole("button", { name: "Not now" })).toBeTruthy();
    }
    noBadNumbers();
  });

  it("I don't have one is kept and never asked again; Change an answer asks again", async () => {
    const user = userEvent.setup();
    const { view } = await open();
    await user.click(
      within(await rowOf("Savings")).getByRole("button", { name: "I don't have one" }),
    );
    await waitFor(async () =>
      expect((await saved()).savings).toEqual({ value: "none", at: "2026-12-03" }),
    );
    await waitFor(async () => expect(await summary()).toHaveTextContent("7 to look at"));
    // Reopened: still answered
    view.unmount();
    await open();
    const row = await rowOf("Savings");
    await waitFor(() => expect(row).toHaveTextContent("You said you don't have one."));
    expect(within(row).queryByRole("button", { name: "Add it" })).toBeNull();
    await user.click(within(row).getByRole("button", { name: "Change an answer" }));
    await waitFor(async () => expect((await saved()).savings).toBeUndefined());
    await waitFor(() => expect(within(row).getByRole("button", { name: "Not now" })).toBeTruthy());
  });

  it("Not now rests this month and asks again next check-in period", async () => {
    const user = userEvent.setup();
    const { view } = await open();
    await user.click(within(await rowOf("Retirement")).getByRole("button", { name: "Not now" }));
    await waitFor(async () =>
      expect((await saved()).retirement).toEqual({ value: "later", at: "2026-12-03" }),
    );
    const row = await rowOf("Retirement");
    await waitFor(() => expect(row).toHaveTextContent("Not now. We'll ask next check-in."));
    // Still offered to add, never Not now twice
    expect(within(row).getByRole("button", { name: "Add it" })).toBeTruthy();
    expect(within(row).queryByRole("button", { name: "Not now" })).toBeNull();
    expect(await summary()).toHaveTextContent("7 to look at");
    view.unmount();

    // Later the same month: still resting
    vi.setSystemTime(new Date("2026-12-28T12:00:00"));
    const second = await open();
    await waitFor(async () =>
      expect(await rowOf("Retirement")).toHaveTextContent("Not now. We'll ask next check-in."),
    );
    second.view.unmount();

    // The next check-in period: asked again
    vi.setSystemTime(new Date("2027-01-02T12:00:00"));
    await open();
    await waitFor(async () =>
      expect(await rowOf("Retirement")).toHaveTextContent("Not added yet."),
    );
    expect(await summary()).toHaveTextContent("8 to look at");
  });

  it("a plan without linking: Link a bank · Not on your plan opens the plans", async () => {
    const user = userEvent.setup();
    await open(); // Private: bank_links_max 0
    await user.click(
      within(await rowOf("Checking or debit")).getByRole("button", { name: "Add it" }),
    );
    const sheet = await screen.findByRole("dialog", { name: "Checking or debit" });
    const link = await within(sheet).findByRole("link", { name: /Link a bank/ });
    await waitFor(() => expect(link).toHaveTextContent("Not on your plan"));
    expect(link).toHaveAttribute("href", "/me/plan");
    expect(document.body.textContent).not.toMatch(/coming soon/i);
  });

  it("Connected: Link a bank opens Linked banks; loans and things owned don't offer it", async () => {
    const user = userEvent.setup();
    await open(
      "/accounts-check",
      installFakeApi({ session: readySession(), billing: connected() }),
    );
    await user.click(within(await rowOf("Credit card")).getByRole("button", { name: "Add it" }));
    let sheet = await screen.findByRole("dialog", { name: "Credit card" });
    await waitFor(() =>
      expect(within(sheet).getByRole("link", { name: "Link a bank" })).toHaveAttribute(
        "href",
        "/me/linking",
      ),
    );
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await user.click(
      within(await rowOf("Home, car or other things you own")).getByRole("button", {
        name: "Add it",
      }),
    );
    sheet = await screen.findByRole("dialog", { name: "Home, car or other things you own" });
    expect(within(sheet).queryByRole("link", { name: /Link a bank/ })).toBeNull();
    expect(within(sheet).queryByRole("link", { name: "Add a statement" })).toBeNull();
    expect(within(sheet).getByRole("button", { name: "Type its balance" })).toBeTruthy();
  });

  it("Add it → Add a statement opens the import", async () => {
    const user = userEvent.setup();
    await open();
    await user.click(within(await rowOf("Investments")).getByRole("button", { name: "Add it" }));
    const sheet = await screen.findByRole("dialog", { name: "Investments" });
    await user.click(within(sheet).getByRole("link", { name: "Add a statement" }));
    expect(
      await screen.findByRole("heading", { level: 1, name: "Import a statement" }),
    ).toBeTruthy();
  });

  it("Type its balance: Net worth's sheet, the kind picked, then Added ✓", async () => {
    const user = userEvent.setup();
    await open();
    await user.click(within(await rowOf("Investments")).getByRole("button", { name: "Add it" }));
    await user.click(
      within(await screen.findByRole("dialog", { name: "Investments" })).getByRole("button", {
        name: "Type its balance",
      }),
    );
    const sheet = await screen.findByRole("dialog", { name: "Something you own" });
    expect(within(sheet).getByRole("radio", { name: "Investments" })).toBeChecked();
    // Never a dead button: Save with no name says what's missing
    await user.click(within(sheet).getByRole("button", { name: "Save" }));
    expect(await within(sheet).findByRole("alert")).toHaveTextContent("Give it a name");
    await user.type(within(sheet).getByRole("textbox", { name: "Name" }), "Made-up brokerage");
    await user.type(within(sheet).getByRole("textbox", { name: "What it's worth" }), "12,500");
    await user.click(within(sheet).getByRole("button", { name: "Save" }));
    await waitFor(async () => {
      const items = await openDb("u1").net_worth_items.toArray();
      expect(items).toHaveLength(1);
      expect(items[0]).toMatchObject({
        kind: "asset",
        group: "investments",
        label: "Made-up brokerage",
        value_cents: 1250000,
        source: "manual",
      });
    });
    await waitFor(async () => expect(await rowOf("Investments")).toHaveTextContent("Added ✓"));
    expect((await saved()).investments).toEqual({ value: "added", at: "2026-12-03" });
    expect(await summary()).toHaveTextContent("7 to look at");
  });

  it("Type its balance for a loan picks a loan; another kind picked counts as that one", async () => {
    const user = userEvent.setup();
    await open();
    await user.click(
      within(await rowOf("Home or car loan")).getByRole("button", { name: "Add it" }),
    );
    await user.click(
      within(await screen.findByRole("dialog", { name: "Home or car loan" })).getByRole("button", {
        name: "Type its balance",
      }),
    );
    const sheet = await screen.findByRole("dialog", { name: "Something you owe" });
    expect(within(sheet).getByRole("radio", { name: "Mortgage" })).toBeChecked();
    await user.click(within(sheet).getByRole("radio", { name: "Student loans" }));
    await user.type(within(sheet).getByRole("textbox", { name: "Name" }), "Made-up college");
    await user.type(within(sheet).getByRole("textbox", { name: "Amount owed" }), "9000");
    await user.click(within(sheet).getByRole("button", { name: "Save" }));
    await waitFor(async () => expect(await rowOf("Other loans")).toHaveTextContent("Added ✓"));
    expect(await rowOf("Home or car loan")).toHaveTextContent("Not added yet.");
  });

  it("Type its balance for an account: Accounts' add form, type picked, back here Added ✓", async () => {
    const user = userEvent.setup();
    await open();
    await user.click(within(await rowOf("Savings")).getByRole("button", { name: "Add it" }));
    await user.click(
      within(await screen.findByRole("dialog", { name: "Savings" })).getByRole("button", {
        name: "Type its balance",
      }),
    );
    const sheet = await screen.findByRole("dialog", { name: "Add an account" });
    expect(within(sheet).getByRole("combobox", { name: "Type" })).toHaveValue("savings");
    await user.type(within(sheet).getByRole("textbox", { name: "Name" }), "Made-up rainy day");
    await user.click(within(sheet).getByRole("button", { name: "Add" }));
    expect(
      await screen.findByRole("heading", { level: 1, name: "Anything missing?" }),
    ).toBeTruthy();
    await waitFor(async () => expect(await rowOf("Savings")).toHaveTextContent("Added ✓"));
    const added = (await openDb("u1").accounts.toArray()).find(
      (a) => a.label === "Made-up rainy day",
    );
    expect(added?.type).toBe("savings");
  });

  it("search finds it by everyday words and opens it", async () => {
    const ctx = {
      entitlements: { ...FREE_ENTITLEMENTS, ...fakeEntitlements("private") },
      installed: false,
    } as SearchContext;
    for (const q of ["anything missing", "missing accounts", "forgot", "retirement"])
      expect(
        search(q, ctx).map((r) => r.entry.path),
        q,
      ).toContain("/accounts-check");
    const user = userEvent.setup();
    installFakeApi({ session: readySession() });
    renderApp("/me");
    await user.type(
      await screen.findByRole("searchbox", { name: "Search Qash" }),
      "anything missing",
    );
    const results = screen.getByRole("list", { name: "Search results" });
    await user.click(within(results).getByRole("link", { name: /Anything missing/ }));
    expect(
      await screen.findByRole("heading", { level: 1, name: "Anything missing?" }),
    ).toBeTruthy();
  });

  it("has no axe violations, with answers given and the Add it sheet open", async () => {
    const user = userEvent.setup();
    await answers({
      savings: { value: "none", at: "2026-12-01" },
      retirement: { value: "later", at: "2026-12-02" },
    });
    await openDb("u1").accounts.add(account("chk", "checking"));
    await open();
    await waitFor(async () =>
      expect(await rowOf("Checking or debit")).toHaveTextContent("Added ✓"),
    );
    await noAxe();
    await user.click(within(await rowOf("Investments")).getByRole("button", { name: "Add it" }));
    await screen.findByRole("dialog", { name: "Investments" });
    await noAxe();
  });
});

describe("where it shows: the goal check-in and Connections", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(DEC_3);
    resetEntitlements();
  });
  afterEach(() => vi.useRealTimers());

  async function aGoal() {
    await createGoal(
      openDb("u1"),
      {
        kind: "save",
        title: "Made-up trip",
        target_cents: 100000,
        target_days: null,
        label: null,
        category_id: null,
        start_date: "2026-10-01",
        end_date: "2027-06-30",
        baseline_cents: null,
        group_id: null,
      } as Parameters<typeof createGoal>[1],
      new Date("2026-10-01T12:00:00"),
    );
  }

  it("the check-in shows only kinds to answer, and hides the card once all are answered", async () => {
    const user = userEvent.setup();
    await aGoal();
    await openDb("u1").accounts.add(account("chk", "checking"));
    await answers({
      savings: { value: "none", at: "2026-11-02" },
      retirement: { value: "later", at: "2026-12-02" }, // this period: resting
      investments: { value: "later", at: "2026-11-15" }, // an earlier period: asked again
    });
    await open("/goals/check-in");
    const card = await screen.findByRole("region", { name: "Anything missing?" });
    const list = within(card).getByRole("list", { name: "Kinds to look at" });
    const names = within(list)
      .getAllByText(/.+/, { selector: ".acheck__name" })
      .map((n) => n.textContent);
    expect(names).toEqual([
      "Credit card",
      "Investments",
      "Home or car loan",
      "Other loans",
      "Home, car or other things you own",
    ]);
    expect(card).toHaveTextContent("5 to look at");
    expect(within(card).getByRole("link", { name: "See every kind" })).toHaveAttribute(
      "href",
      "/accounts-check",
    );
    for (const name of names) {
      const row = within(list)
        .getByText(name as string, { selector: ".acheck__name" })
        .closest("li");
      await user.click(
        within(row as HTMLElement).getByRole("button", { name: "I don't have one" }),
      );
    }
    await waitFor(() =>
      expect(screen.queryByRole("region", { name: "Anything missing?" })).toBeNull(),
    );
    await noAxe();
  });

  it("Connections: one Anything missing? row in Needs attention, gone when answered", async () => {
    const user = userEvent.setup();
    await open("/me/connections");
    const row = await screen.findByRole("group", { name: "Anything missing?" });
    expect(screen.getByRole("heading", { name: "Needs attention" })).toBeTruthy();
    expect(row).toHaveTextContent("8 to look at");
    expect(within(row).getByText("Missing")).toHaveClass("word--warn");
    await user.click(within(row).getByRole("button", { name: "Open" }));
    expect(
      await screen.findByRole("heading", { level: 1, name: "Anything missing?" }),
    ).toBeTruthy();
  });

  it("Connections shows no row when every kind is added or answered", async () => {
    await seedEverything();
    await open("/me/connections");
    await screen.findByRole("heading", { level: 1, name: "Connections" });
    await screen.findByRole("list", { name: "Extensions" });
    await waitFor(() =>
      expect(screen.queryByRole("group", { name: "Anything missing?" })).toBeNull(),
    );
  });
});

describe("Anything missing? when things go wrong", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(DEC_3);
    resetEntitlements();
  });
  afterEach(() => {
    vi.useRealTimers();
    setAmountsHidden(false);
    setSystemDark(false);
    setViewportWidth(390);
  });

  it("no accounts at all, not even Cash: every kind asked, no crash", async () => {
    await openDb("u1").accounts.clear();
    await open();
    expect(await summary()).toHaveTextContent("8 to look at");
    noBadNumbers();
  });

  it("everything present: All set, nothing to look at, no card in the check-in", async () => {
    await seedEverything();
    const { view } = await open();
    const card = await summary();
    await waitFor(() => expect(within(card).getByText("All set")).toHaveClass("word--good"));
    expect(card).toHaveTextContent("Nothing to look at.");
    for (const k of CHECK_KINDS) expect(await rowOf(k.label)).toHaveTextContent("Added ✓");
    expect(screen.queryByRole("button", { name: "Add it" })).toBeNull();
    noBadNumbers();
    view.unmount();
    await open("/goals/check-in");
    await screen.findByRole("heading", { level: 1, name: "Goal check-in" });
    expect(screen.queryByRole("region", { name: "Anything missing?" })).toBeNull();
  });

  it("50 accounts: one Added row, nothing repeated", async () => {
    await openDb("u1").accounts.bulkAdd(
      Array.from({ length: 50 }, (_, i) => account(`a${i}`, i % 2 ? "checking" : "credit_card")),
    );
    await open();
    await waitFor(async () =>
      expect(await rowOf("Checking or debit")).toHaveTextContent("Added ✓"),
    );
    expect(await rowOf("Credit card")).toHaveTextContent("Added ✓");
    expect(
      within(await screen.findByRole("list", { name: "Every kind" })).getAllByRole("listitem"),
    ).toHaveLength(8);
    expect(await summary()).toHaveTextContent("6 to look at");
  });

  it("junk saved answers read as unanswered, and the next answer saves cleanly", async () => {
    const user = userEvent.setup();
    await answers({
      savings: { value: "maybe", at: "2026-12-01" },
      checking: { value: "none", at: "yesterday" },
      yacht: { value: "none", at: "2026-12-01" },
      credit_card: 7,
    });
    await open();
    expect(await summary()).toHaveTextContent("8 to look at");
    await user.click(
      within(await rowOf("Savings")).getByRole("button", { name: "I don't have one" }),
    );
    await waitFor(async () =>
      expect(await saved()).toEqual({ savings: { value: "none", at: "2026-12-03" } }),
    );
    noBadNumbers();
  });

  it("not even an object saved: still asks, no crash", async () => {
    await answers("garbage");
    await open();
    expect(await summary()).toHaveTextContent("8 to look at");
  });

  it("the only account of its kind removed: asked again", async () => {
    await openDb("u1").accounts.add(account("sav", "savings"));
    await answers({ savings: { value: "added", at: "2026-12-01" } });
    await open();
    await waitFor(async () => expect(await rowOf("Savings")).toHaveTextContent("Added ✓"));
    await openDb("u1").accounts.delete("sav");
    await waitFor(async () => expect(await rowOf("Savings")).toHaveTextContent("Not added yet."));
    expect(within(await rowOf("Savings")).getByRole("button", { name: "Not now" })).toBeTruthy();
  });

  it("offline: the screen and the Add it sheet still work", async () => {
    const user = userEvent.setup();
    const api = installFakeApi({ session: readySession() });
    const real = globalThis.fetch;
    // Everything but the session check fails the way fetch does with no network
    globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = input instanceof Request ? input.url : String(input);
      if (!new URL(url, "http://localhost").pathname.startsWith("/api/auth/session"))
        throw new TypeError("Failed to fetch");
      return real(input, init);
    };
    onTestFinished(() => {
      globalThis.fetch = real;
    });
    await open("/accounts-check", api);
    expect(await summary()).toHaveTextContent("8 to look at");
    await user.click(
      within(await rowOf("Checking or debit")).getByRole("button", { name: "Add it" }),
    );
    const sheet = await screen.findByRole("dialog", { name: "Checking or debit" });
    expect(within(sheet).getByRole("link", { name: /Link a bank/ })).toBeTruthy();
    expect(within(sheet).getByRole("link", { name: "Add a statement" })).toBeTruthy();
    noBadNumbers();
  });

  it("the plan and linking servers failing: no crash, Link a bank still offered", async () => {
    const user = userEvent.setup();
    await open(
      "/accounts-check",
      installFakeApi({
        session: readySession(),
        serverDown: (p) => p.startsWith("/api/linking") || p.startsWith("/api/billing"),
      }),
    );
    await user.click(within(await rowOf("Savings")).getByRole("button", { name: "Add it" }));
    const sheet = await screen.findByRole("dialog", { name: "Savings" });
    expect(within(sheet).getByRole("link", { name: /Link a bank/ })).toBeTruthy();
    noBadNumbers();
  });

  it("Hide amounts, 320px and 1400px, dark: the same rows, no broken values", async () => {
    setAmountsHidden(true);
    setSystemDark(true);
    for (const width of [320, 1400]) {
      setViewportWidth(width);
      const { view } = await open();
      expect(await summary()).toHaveTextContent("8 to look at");
      expect(
        within(await screen.findByRole("list", { name: "Every kind" })).getAllByRole("listitem"),
      ).toHaveLength(8);
      noBadNumbers();
      await noAxe();
      view.unmount();
    }
  });

  it("a goal list the check-in can't read never hides the card", async () => {
    const g = { id: "junk" } as unknown as Goal;
    await openDb("u1")
      .goals.put(g)
      .catch(() => undefined);
    await open("/goals/check-in");
    expect(await screen.findByRole("region", { name: "Anything missing?" })).toBeTruthy();
  });
});

/**
 * Connections (`/me/connections`, owner decision, December 8, 2026): every way data gets into
 * Qash in one place. What needs attention first, then banks, the extension and imports, each
 * with what it reads and sends. Made-up banks and orders only.
 */
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import axe from "axe-core";
import { openDb, type RetailOrder, type StatementImport } from "../../src/data/db.ts";
import {
  ACCOUNTS_CHECK_SETTING,
  CHECK_KINDS,
} from "../../src/features/accountscheck/accountsCheck.ts";
import { billingState } from "../../src/features/billing/billing.ts";
import { FREE_ENTITLEMENTS, resetEntitlements } from "../../src/features/billing/entitlements.ts";
import {
  BANK_READS,
  BANK_SENDS,
  EXTENSION_READS,
  EXTENSION_SENDS,
  FILE_READS,
  FILE_SENDS,
} from "../../src/features/connections/sources.ts";
import { type SearchContext, search } from "../../src/features/search/searchEngine.ts";
import { setAmountsHidden } from "../../src/lib/hideAmounts.ts";
import {
  type FakeApi,
  fakeEntitlements,
  installFakeApi,
  privateBilling,
  readySession,
} from "../fakeApi.ts";
import { renderApp } from "../render.tsx";
import { setSystemDark, setViewportWidth } from "../setup.ts";

const TODAY = new Date("2026-12-08T12:00:00");
const connected = () => ({ ...privateBilling(), plan: "connected" as const });

function bank(id: string, name: string, over: Record<string, unknown> = {}) {
  return {
    id,
    institution_name: name,
    created_at: "2026-11-01T18:00:00Z",
    status: "ok",
    updates_available: false,
    new_accounts: false,
    last_synced_at: "2026-12-08T09:00:00",
    authorized_at: "2026-11-01T18:00:00Z",
    renew_by: "2027-11-01T18:00:00Z",
    renew_due: false,
    expired: false,
    ...over,
  };
}

function order(id: string, updated_at: string, ordered_on = "2026-12-01"): RetailOrder {
  return {
    id,
    store: "amazon",
    ordered_on,
    total_cents: 2599,
    items: [{ name: "Made-up kettle", cents: 2599 }],
    entry_id: null,
    created_at: updated_at,
    updated_at,
  };
}

function statement(id: string, created_at: string): StatementImport {
  return {
    id,
    account_id: "cash",
    format: "csv",
    template_key: null,
    file_name: "made-up.csv",
    period_start: "2026-11-01",
    period_end: "2026-11-30",
    ending_balance_cents: null,
    rows_found: 3,
    rows_added: 3,
    rows_skipped: 0,
    file_key: null,
    status: "done",
    created_at,
  };
}

async function open(api?: FakeApi) {
  renderApp("/me/connections");
  expect(await screen.findByRole("heading", { level: 1, name: "Connections" })).toBeTruthy();
  if (api) await waitFor(() => expect(api.calls.some((c) => c.path === "/api/linking")).toBe(true));
}

/** Nothing on screen reads as a broken number or a missing value. */
function noBrokenText() {
  const text = document.body.textContent ?? "";
  expect(text).not.toMatch(/NaN|Infinity|undefined|null/);
  for (const el of Array.from(document.body.querySelectorAll("*")))
    for (const a of Array.from(el.attributes))
      expect(`${a.name}=${a.value}`).not.toMatch(/NaN|Infinity|undefined/);
}

describe("Connections", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(TODAY);
    resetEntitlements();
    billingState.lastUrl = null;
  });
  afterEach(() => {
    vi.useRealTimers();
    setAmountsHidden(false);
    setSystemDark(false);
    setViewportWidth(390);
  });

  it("shows banks, the extension and imports, each with what it reads and sends", async () => {
    const api = installFakeApi({ session: readySession(), billing: connected() });
    api.linking.connections.push(bank("bc1", "First Platypus Bank"));
    const db = openDb("u1");
    await db.retail_orders.bulkAdd([
      order("amazon:0000000a", "2026-12-06T10:00:00"),
      order("amazon:0000000b", "2026-12-07T10:00:00"),
    ]);
    await db.statement_imports.bulkAdd([
      statement("s1", "2026-11-02T10:00:00"),
      statement("s2", "2026-12-03T10:00:00"),
    ]);
    // Every kind answered, so "Anything missing?" asks nothing (accounts-check.test.tsx)
    await db.settings.put({
      key: ACCOUNTS_CHECK_SETTING,
      value: Object.fromEntries(
        CHECK_KINDS.map((k) => [k.id, { value: "none", at: "2026-12-01" }]),
      ),
      updated_at: "2026-12-01T00:00:00Z",
    });
    await open(api);

    const banks = await screen.findByRole("list", { name: "Banks & cards" });
    const row = await within(banks).findByRole("link", { name: /First Platypus Bank/ });
    expect(row).toHaveAttribute("href", "/me/linking");
    expect(row).toHaveTextContent("Synced today");
    expect(row).toHaveTextContent(BANK_READS);
    expect(row).toHaveTextContent(BANK_SENDS);
    // Not on this device yet: Linked banks' Bring it here
    expect(row).toHaveTextContent("Bring");

    const ext = within(screen.getByRole("list", { name: "Extensions" })).getByRole("link", {
      name: /Qash Orders/,
    });
    expect(ext).toHaveAttribute("href", "/me/orders");
    expect(ext).toHaveTextContent("Last orders yesterday · 2 orders");
    expect(ext).toHaveTextContent(EXTENSION_READS);
    expect(ext).toHaveTextContent(EXTENSION_SENDS);
    expect(ext).toHaveTextContent("Active");

    const imports = screen.getByRole("list", { name: "Imports" });
    const st = within(imports).getByRole("link", { name: /Statements/ });
    expect(st).toHaveAttribute("href", "/me/documents");
    expect(st).toHaveTextContent("2 files · last Dec 3");
    expect(st).toHaveTextContent(FILE_READS);
    expect(st).toHaveTextContent(FILE_SENDS);
    expect(within(imports).getByRole("link", { name: /Add a file/ })).toHaveAttribute(
      "href",
      "/import",
    );
    expect(screen.queryByRole("heading", { name: "Needs attention" })).toBeNull();
    noBrokenText();
  });

  it("a bank asking to sign in again comes first, and its button opens the bank's page", async () => {
    const user = userEvent.setup();
    const api = installFakeApi({ session: readySession(), billing: connected() });
    api.linking.connections.push(
      bank("bc1", "First Platypus Bank", { status: "login_required" }),
      bank("bc2", "Second Wombat Credit Union", { new_accounts: true }),
      bank("bc3", "Third Quokka Bank"),
    );
    await open(api);
    const heading = await screen.findByRole("heading", { name: "Needs attention" });
    const banksHeading = screen.getByRole("heading", { name: "Banks & cards" });
    // Needs attention is above the list
    expect(
      heading.compareDocumentPosition(banksHeading) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    const signIn = screen.getByRole("group", { name: "First Platypus Bank: Sign in" });
    expect(signIn).toHaveTextContent("Your bank asks you to sign in again.");
    expect(screen.getByRole("group", { name: "Second Wombat Credit Union: Found" })).toBeTruthy();
    expect(screen.queryByRole("group", { name: /Third Quokka Bank:/ })).toBeNull();
    const list = screen.getByRole("list", { name: "Banks & cards" });
    expect(within(list).getByRole("link", { name: /First Platypus Bank/ })).toHaveTextContent(
      "Sign in",
    );
    await user.click(within(signIn).getByRole("button", { name: "Sign in again" }));
    await waitFor(() =>
      expect(api.calls.some((c) => c.path === "/api/linking/bc1/relink")).toBe(true),
    );
    await waitFor(() => expect(billingState.lastUrl).toMatch(/hosted\.plaid\.com/));
  });

  it("a plan without linking shows one row: Link a bank · Not on your plan", async () => {
    installFakeApi({ session: readySession(), billing: privateBilling() });
    await openDb("u1").statement_imports.add(statement("s1", "2026-12-01T10:00:00"));
    await open();
    const list = await screen.findByRole("list", { name: "Banks & cards" });
    const row = await within(list).findByRole("link", { name: /Link a bank/ });
    expect(row).toHaveTextContent("Not on your plan");
    expect(row).toHaveAttribute("href", "/me/plan");
    expect(document.body.textContent).not.toMatch(/coming soon/i);
  });

  it("the chips filter the sections and are not saved", async () => {
    const user = userEvent.setup();
    const api = installFakeApi({ session: readySession(), billing: connected() });
    api.linking.connections.push(bank("bc1", "First Platypus Bank"));
    await open(api);
    await screen.findByRole("list", { name: "Banks & cards" });
    await user.click(screen.getByRole("radio", { name: "Extensions" }));
    expect(screen.queryByRole("list", { name: "Banks & cards" })).toBeNull();
    expect(screen.queryByRole("list", { name: "Imports" })).toBeNull();
    expect(screen.getByRole("list", { name: "Extensions" })).toBeTruthy();
    await user.click(screen.getByRole("radio", { name: "Imports" }));
    expect(screen.getByRole("list", { name: "Imports" })).toBeTruthy();
    expect(screen.queryByRole("list", { name: "Extensions" })).toBeNull();
    await user.click(screen.getByRole("radio", { name: "Banks" }));
    expect(screen.getByRole("list", { name: "Banks & cards" })).toBeTruthy();
    await user.click(screen.getByRole("radio", { name: "All" }));
    expect(screen.getAllByRole("list")).toHaveLength(3);
    expect(Object.keys(localStorage).filter((k) => /conn/.test(k))).toEqual([]);
  });

  it("with nothing at all: Nothing connected yet, with Add a file and Link a bank", async () => {
    const user = userEvent.setup();
    const api = installFakeApi({ session: readySession(), billing: connected() });
    await open(api);
    const card = await screen.findByRole("group", { name: "Nothing connected" });
    expect(card).toHaveTextContent("Nothing connected yet.");
    expect(within(card).getByRole("button", { name: "Link a bank" })).toBeTruthy();
    // The extension still says how to set it up
    expect(
      within(screen.getByRole("list", { name: "Extensions" })).getByRole("link", {
        name: /Qash Orders/,
      }),
    ).toHaveTextContent("Not set up");
    await user.click(within(card).getByRole("button", { name: "Add a file" }));
    expect(
      await screen.findByRole("heading", { level: 1, name: /statement|import|add/i }),
    ).toBeTruthy();
  });

  it("empty on a plan without linking offers only Add a file", async () => {
    installFakeApi({ session: readySession(), billing: privateBilling() });
    await open();
    const card = await screen.findByRole("group", { name: "Nothing connected" });
    await waitFor(() =>
      expect(within(card).getByRole("button", { name: "Add a file" })).toBeTruthy(),
    );
    expect(within(card).queryByRole("button", { name: "Link a bank" })).toBeNull();
  });

  it("is reachable from Me → Money & data, first in the list", async () => {
    const user = userEvent.setup();
    installFakeApi({ session: readySession() });
    renderApp("/me/data");
    const list = await screen.findByRole("list", { name: "Accounts" });
    const first = within(list).getAllByRole("link")[0] as HTMLElement;
    expect(first).toHaveAccessibleName(/Connections/);
    await user.click(first);
    expect(await screen.findByRole("heading", { level: 1, name: "Connections" })).toBeTruthy();
  });

  it("search finds it by connections, plugins, extension and linked bank", async () => {
    const ctx = {
      entitlements: { ...FREE_ENTITLEMENTS, ...fakeEntitlements("private") },
      installed: false,
    } as SearchContext;
    for (const q of ["connections", "plugins", "extension", "linked bank"])
      expect(
        search(q, ctx).map((r) => r.entry.path),
        q,
      ).toContain("/me/connections");
    const user = userEvent.setup();
    installFakeApi({ session: readySession() });
    renderApp("/me");
    await user.type(await screen.findByRole("searchbox", { name: "Search Qash" }), "plugins");
    const results = screen.getByRole("list", { name: "Search results" });
    await user.click(within(results).getByRole("link", { name: /Connections/ }));
    expect(await screen.findByRole("heading", { level: 1, name: "Connections" })).toBeTruthy();
  });

  it("has no axe violations, with attention, rows and the empty card", async () => {
    const api = installFakeApi({ session: readySession(), billing: connected() });
    api.linking.connections.push(bank("bc1", "First Platypus Bank", { status: "login_required" }));
    const { container } = renderApp("/me/connections");
    await screen.findByRole("heading", { name: "Needs attention" });
    const results = await axe.run(container, { rules: { "color-contrast": { enabled: false } } });
    expect(results.violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
  });
});

describe("Connections under stress", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(TODAY);
    resetEntitlements();
  });
  afterEach(() => {
    vi.useRealTimers();
    setAmountsHidden(false);
    setSystemDark(false);
    setViewportWidth(390);
  });

  it("0 and 20 connections, very long names", async () => {
    const api = installFakeApi({ session: readySession(), billing: connected() });
    await openDb("u1").statement_imports.add(statement("s1", "2026-12-01T10:00:00"));
    await open(api);
    const list = await screen.findByRole("list", { name: "Banks & cards" });
    // 0 connections, linking allowed: one row to link a bank
    expect(within(list).getByRole("link", { name: /Link a bank/ })).toHaveAttribute(
      "href",
      "/me/linking",
    );
  });

  it("20 connections with very long names all list, none lost", async () => {
    const api = installFakeApi({ session: readySession(), billing: connected() });
    const long =
      "The Extremely Long Named Cooperative Federal Savings and Loan Association of Nowhere";
    for (let i = 0; i < 20; i++)
      api.linking.connections.push(
        bank(`bc${i}`, `${long} ${i}`, i % 5 === 0 ? { status: "login_required" } : {}),
      );
    await open(api);
    const list = await screen.findByRole("list", { name: "Banks & cards" });
    await waitFor(() => expect(within(list).getAllByRole("link")).toHaveLength(20));
    expect(screen.getAllByRole("button", { name: "Sign in again" })).toHaveLength(4);
    noBrokenText();
  });

  it("orders with odd and old dates never show a broken date", async () => {
    installFakeApi({ session: readySession(), billing: connected() });
    await openDb("u1").retail_orders.bulkAdd([
      order("amazon:0000000a", "not a date", "2001-02-03"),
      order("amazon:0000000b", "1999-01-01T00:00:00"),
      order("amazon:0000000c", ""),
    ]);
    await open();
    const ext = await within(await screen.findByRole("list", { name: "Extensions" })).findByRole(
      "link",
      { name: /Qash Orders/ },
    );
    expect(ext).toHaveTextContent("Last orders Jan 1, 1999 · 3 orders");
    noBrokenText();
  });

  it("orders whose dates are all broken show the count only", async () => {
    installFakeApi({ session: readySession(), billing: connected() });
    await openDb("u1").retail_orders.add(order("amazon:0000000a", "garbage"));
    await open();
    const ext = await within(await screen.findByRole("list", { name: "Extensions" })).findByRole(
      "link",
      { name: /Qash Orders/ },
    );
    expect(ext).toHaveTextContent("1 order");
    expect(ext).not.toHaveTextContent("Last orders");
    noBrokenText();
  });

  it("the linking API failing: says so, extensions and imports still show", async () => {
    const api = installFakeApi({
      session: readySession(),
      billing: connected(),
      serverDown: (p) => p.startsWith("/api/linking"),
    });
    await open(api);
    expect(await screen.findByRole("alert")).toHaveTextContent(/offline|can't be read/);
    expect(screen.getByRole("list", { name: "Extensions" })).toBeTruthy();
    expect(screen.getByRole("list", { name: "Imports" })).toBeTruthy();
    // Never the empty card while the banks are unknown
    expect(screen.queryByRole("group", { name: "Nothing connected" })).toBeNull();
    expect(
      within(screen.getByRole("list", { name: "Banks & cards" })).getByRole("link", {
        name: /Linked banks & cards/,
      }),
    ).toHaveAttribute("href", "/me/linking");
    noBrokenText();
  });

  it("offline for linking: the offline words, never a crash", async () => {
    installFakeApi({ session: readySession(), billing: connected() });
    const real = globalThis.fetch;
    globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = input instanceof Request ? input.url : String(input);
      if (new URL(url, "http://localhost").pathname.startsWith("/api/linking"))
        throw new TypeError("Failed to fetch");
      return real(input, init);
    };
    await open();
    expect(await screen.findByRole("alert")).toHaveTextContent("You're offline.");
    expect(screen.getByRole("list", { name: "Extensions" })).toBeTruthy();
    noBrokenText();
  });

  it("Hide amounts, dark mode, 320px and 1400px: the same screen, nothing broken", async () => {
    for (const [width, dark] of [
      [320, true],
      [1400, false],
    ] as const) {
      setAmountsHidden(true);
      setSystemDark(dark);
      setViewportWidth(width);
      const api = installFakeApi({ session: readySession(), billing: connected() });
      api.linking.connections.push(bank("bc1", "First Platypus Bank"));
      await openDb("u1").retail_orders.put(order("amazon:0000000a", "2026-12-07T10:00:00"));
      const { unmount } = renderApp("/me/connections");
      const list = await screen.findByRole("list", { name: "Banks & cards" });
      expect(within(list).getByRole("link", { name: /First Platypus Bank/ })).toBeTruthy();
      expect(document.documentElement.dataset.mode ?? "").not.toMatch(/undefined/);
      noBrokenText();
      unmount();
    }
  });
});

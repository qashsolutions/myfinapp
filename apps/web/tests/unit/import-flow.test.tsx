import { readFileSync } from "node:fs";
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, vi } from "vitest";
import { openDb, seedDefaults } from "../../src/data/db.ts";
import { parseAmount } from "../../src/engine/bridge.ts";
import { findTransferPartner } from "../../src/features/entries/transfers.ts";
import { commitImport, parseFile, prepareRows } from "../../src/features/imports/importFlow.ts";
import { applyMapping, guessMapping } from "../../src/importers/csv.ts";
import { extractLines } from "../../src/importers/pdf/extract.ts";
import { installFakeApi, readySession } from "../fakeApi.ts";
import { renderApp } from "../render.tsx";

// The seeded entries and statements are dated October 2026; the screens show the current month,
// so the clock is pinned to a day in that month (these broke when November began).
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-10-31T12:00:00"));
});
afterEach(() => {
  vi.useRealTimers();
});

const fixture = (name: string) => readFileSync(`${process.cwd()}/tests/fixtures/${name}`, "utf8");
const fileOf = (name: string, type: string) => new File([fixture(name)], name, { type });

async function start(path = "/import") {
  const fake = installFakeApi({ session: readySession() });
  renderApp(path);
  await screen.findByRole("heading", { level: 1, name: "Import a statement" });
  return fake;
}

/**
 * Background traffic the shell makes on every screen: the session read, the notification
 * settings read, the groups list, the alert schedule (dates, types and keys only) and the plan's
 * limits. Anything else during an import is a leak.
 */
const BACKGROUND = new Set([
  "/api/auth/session",
  "/api/notifications/settings",
  "/api/groups",
  "/api/alerts/schedule",
  "/api/billing/entitlements",
]);
const onlySessionReads = (calls: Array<{ method: string; path: string; body?: unknown }>) => {
  for (const c of calls)
    if (c.path === "/api/alerts/schedule")
      expect(JSON.stringify(c.body ?? {})).not.toMatch(/cents|amount|merchant|account|balance/i);
  return calls.filter((c) => !BACKGROUND.has(c.path));
};

describe("statement import, read on the device", () => {
  it("CSV: file and account, match columns, review, import; nothing is uploaded", {
    timeout: 15_000,
  }, async () => {
    const user = userEvent.setup();
    const fake = await start();
    await user.upload(
      screen.getByLabelText(/Choose a statement file/),
      fileOf("statement_oct.csv", "text/csv"),
    );
    // The file's name and one line of what it holds (November 16, 2026).
    expect(await screen.findByText("statement_oct.csv")).toBeInTheDocument();
    expect(screen.getByText("CSV · 4 rows")).toBeInTheDocument();
    expect(
      screen.getByText("Read one at a time, on this device. Never uploaded."),
    ).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "+ New account" }));
    await user.type(screen.getByLabelText("Account name"), "Everyday checking");
    await user.type(screen.getByLabelText("Last 4 digits (optional)"), "4821");
    await user.click(screen.getByRole("button", { name: "Add account" }));
    expect(await screen.findByRole("radio", { name: /Everyday checking/ })).toBeChecked();
    await user.click(screen.getByRole("button", { name: "Read file" }));

    expect(
      await screen.findByRole("heading", { level: 1, name: "Match columns" }),
    ).toBeInTheDocument();
    expect(screen.getByLabelText("Date")).toHaveDisplayValue("Posting Date");
    expect(screen.getByLabelText("Amount")).toHaveDisplayValue("Amount");
    expect(screen.getByLabelText("Balance (optional)")).toHaveDisplayValue("Balance");
    expect(screen.getByLabelText("Date format")).toHaveDisplayValue("MM/DD/YYYY");
    const preview = await screen.findByRole("list", { name: "Preview of the first rows" });
    expect(await within(preview).findByText("PAYMENT TO CARD ••1173")).toBeInTheDocument();
    expect(within(preview).getByText("+$2,400.00")).toBeInTheDocument();
    expect(
      screen.getByRole("switch", { name: "Remember this for Everyday checking" }),
    ).toBeChecked();
    await user.click(screen.getByRole("button", { name: "Looks right" }));

    expect(
      await screen.findByRole("heading", { level: 1, name: "Review import" }),
    ).toBeInTheDocument();
    const stats = screen.getByRole("group", { name: "Rows" });
    expect(
      within(stats)
        .getAllByText(/^\d+$/)
        .map((e) => e.textContent),
    ).toEqual(["4", "4", "0"]);
    const card = screen.getByRole("group", { name: "PAYMENT TO CARD ••1173: transfer?" });
    expect(within(card).getByRole("button", { name: "Yes, transfer" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    const summary = screen.getByRole("region", { name: "Summary" });
    expect(summary).toHaveTextContent("Categorized automatically3");
    expect(summary).toHaveTextContent("Need a category0");
    expect(summary).toHaveTextContent("Ending balance (Oct 8)$2,100.00");
    expect(screen.getByText(/Account number masked to ••4821/)).toBeInTheDocument();
    // The original file is kept only when the person turns it on (November 16, 2026).
    const keep = screen.getByRole("switch", { name: "Keep the file on this device" });
    expect(keep).not.toBeChecked();
    await user.click(keep);
    expect(keep).toBeChecked();
    await user.click(screen.getByRole("button", { name: "Import 4 transactions" }));

    expect(
      await screen.findByRole("heading", { level: 1, name: "Money in & out" }),
    ).toBeInTheDocument();
    expect(await screen.findByText("ACME PAYROLL")).toBeInTheDocument();
    const db = openDb("u1");
    const entries = await db.entries.toArray();
    expect(entries).toHaveLength(4);
    expect(entries.find((e) => e.merchant === "PAYMENT TO CARD ••1173")).toMatchObject({
      is_transfer: true,
      category_id: null,
      source: "import",
      direction: "out",
      amount_cents: 120000,
    });
    expect(entries.find((e) => e.merchant === "CORNER MKT #214")?.category_id).toBe(
      "cat-groceries",
    );
    expect(entries.find((e) => e.merchant === "ACME PAYROLL")).toMatchObject({
      direction: "in",
      category_id: "cat-paycheck",
    });
    expect(entries.every((e) => e.fingerprint && e.import_id && e.raw_description)).toBe(true);
    expect(await db.statement_imports.toArray()).toMatchObject([
      {
        format: "csv",
        rows_found: 4,
        rows_added: 4,
        rows_skipped: 0,
        ending_balance_cents: 210000,
        file_name: "statement_oct.csv",
      },
    ]);
    expect(await db.csv_mappings.count()).toBe(1);
    expect(await db.balance_anchors.toArray()).toMatchObject([
      { as_of: "2026-10-08", balance_cents: 210000, source: "statement" },
    ]);
    expect(await db.files.toArray()).toMatchObject([
      { kind: "statement", name: "statement_oct.csv" },
    ]);
    expect(onlySessionReads(fake.calls)).toEqual([]);
  });

  it("never a dead button: Read file and Add account say what's missing and go to it", async () => {
    const user = userEvent.setup();
    await start();
    // Nothing chosen: the button still works and says what's first.
    const read = screen.getByRole("button", { name: "Read file" });
    expect(read).toBeEnabled();
    await user.click(read);
    expect(screen.getByRole("alert")).toHaveTextContent("Choose a statement file first.");
    expect(screen.getByLabelText(/Choose a statement file/)).toHaveFocus();

    await user.upload(
      screen.getByLabelText(/Choose a statement file/),
      fileOf("statement_oct.csv", "text/csv"),
    );
    await screen.findByText("statement_oct.csv");
    // The message goes once something changes.
    expect(screen.queryByRole("alert")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Read file" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Pick which account this is.");
    expect(screen.getByRole("radio", { name: /Cash/ })).toHaveFocus();

    // Add account with no name: tappable, says so, focuses the name.
    await user.click(screen.getByRole("button", { name: "+ New account" }));
    const add = screen.getByRole("button", { name: "Add account" });
    expect(add).toBeEnabled();
    await user.click(add);
    expect(screen.getByRole("alert")).toHaveTextContent("Name the account first.");
    expect(screen.getByLabelText("Account name")).toHaveFocus();
    await user.type(screen.getByLabelText("Account name"), "Everyday checking");
    expect(screen.queryByRole("alert")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Add account" }));
    expect(await screen.findByRole("radio", { name: /Everyday checking/ })).toBeChecked();
    await user.click(screen.getByRole("button", { name: "Read file" }));
    expect(
      await screen.findByRole("heading", { level: 1, name: "Match columns" }),
    ).toBeInTheDocument();
  });

  it("a statement from an earlier month opens on that month, not an empty one (November 10, 2026)", async () => {
    // Found by e2e/imports.spec.ts: importing October's statement in November landed on
    // "No entries this month", as if nothing had been imported.
    vi.setSystemTime(new Date("2026-11-12T12:00:00"));
    const user = userEvent.setup();
    await start();
    await user.upload(
      screen.getByLabelText(/Choose a statement file/),
      fileOf("checking.qfx", "application/x-qfx"),
    );
    await user.click(await screen.findByRole("button", { name: /^\+ New account: .*4821/ }));
    await user.click(screen.getByRole("button", { name: "Read file" }));
    await user.click(await screen.findByRole("button", { name: "Import 2 transactions" }));
    expect(
      await screen.findByRole("heading", { level: 1, name: "Money in & out" }),
    ).toBeInTheDocument();
    expect(await screen.findByText("October 2026")).toBeInTheDocument();
    expect(await screen.findByText(/CORNER MKT/)).toBeInTheDocument();
  });

  it("re-uploading the same statement creates no duplicates", async () => {
    const user = userEvent.setup();
    const db = openDb("u1");
    await seedDefaults(db);
    const parsed = await parseFile("statement_oct.csv", fixture("statement_oct.csv"));
    const table = parsed.csv as NonNullable<typeof parsed.csv>;
    const mapping = guessMapping(table);
    const { rows } = await applyMapping(table, mapping, parseAmount);
    const first = await prepareRows(db, "acct-cash", rows);
    expect(first).toMatchObject({ found: 4, fresh: 4, duplicates: 0 });
    const cash = await db.accounts.get("acct-cash");
    if (!cash) throw new Error("no cash account");
    await commitImport(db, {
      account: cash,
      format: "csv",
      fileName: "statement_oct.csv",
      prepared: first,
      transfers: new Set(),
      mapping,
      rememberMapping: true,
    });
    expect(await db.entries.count()).toBe(4);

    const again = await prepareRows(db, "acct-cash", rows);
    expect(again).toMatchObject({ found: 4, fresh: 0, duplicates: 4 });

    const fake = await start();
    await user.upload(
      screen.getByLabelText(/Choose a statement file/),
      fileOf("statement_oct.csv", "text/csv"),
    );
    await user.click(await screen.findByRole("radio", { name: /^Cash/ }));
    await user.click(screen.getByRole("button", { name: "Read file" }));
    await screen.findByRole("heading", { level: 1, name: "Match columns" }); // remembered mapping, still shown once
    await user.click(await screen.findByRole("button", { name: "Looks right" }));
    expect(
      await screen.findByRole("heading", { level: 1, name: "Review import" }),
    ).toBeInTheDocument();
    // Nothing new: it says it's the same, when it was added and what it became, and asks.
    const same = await screen.findByRole("region", { name: "Same as before" });
    expect(same).toHaveTextContent(
      /Every transaction in it was added on .*: Cash · 4 transactions\. Nothing new in this file\./,
    );
    expect(within(same).getByRole("button", { name: "Keep what's there" })).toBeEnabled();
    await user.click(within(same).getByRole("button", { name: "Add it anyway" }));
    const stats = screen.getByRole("group", { name: "Rows" });
    expect(
      within(stats)
        .getAllByText(/^\d+$/)
        .map((e) => e.textContent),
    ).toEqual(["4", "0", "4"]);
    // Never a dead button: adding it anyway lists the file again and adds no transaction.
    await user.click(screen.getByRole("button", { name: "Add it to Your documents" }));
    await waitFor(async () => expect(await db.statement_imports.count()).toBe(2));
    expect(await db.entries.count()).toBe(4);
    expect(onlySessionReads(fake.calls)).toEqual([]);
  });

  it("the exact same file again says Same at once; Keep what's there adds nothing", async () => {
    const user = userEvent.setup();
    const db = openDb("u1");
    await seedDefaults(db);
    await start();
    const pickCash = async () => {
      await user.upload(
        (await screen.findAllByLabelText(/Choose a statement file/)).at(-1) as HTMLElement,
        fileOf("statement_oct.csv", "text/csv"),
      );
    };
    await pickCash();
    await user.click(await screen.findByRole("radio", { name: /^Cash/ }));
    await user.click(screen.getByRole("button", { name: "Read file" }));
    await user.click(await screen.findByRole("button", { name: "Looks right" }));
    await user.click(await screen.findByRole("button", { name: "Import 4 transactions" }));
    await waitFor(async () => expect(await db.entries.count()).toBe(4));
    const kept = await db.statement_imports.toArray();
    expect(kept[0]?.file_sha256).toMatch(/^[0-9a-f]{64}$/);

    // The same bytes under another name are still the same file.
    cleanup();
    renderApp("/import");
    await user.upload(
      (await screen.findAllByLabelText(/Choose a statement file/)).at(-1) as HTMLElement,
      new File([fixture("statement_oct.csv")], "renamed.csv", { type: "text/csv" }),
    );
    const same = await screen.findByRole("region", { name: "Same as before" });
    expect(same).toHaveTextContent(/This exact file was added on .*: Cash · 4 transactions\./);
    expect(screen.queryByRole("button", { name: "Read file" })).toBeNull();
    await user.click(within(same).getByRole("button", { name: "Keep what's there" }));
    expect(
      await screen.findByRole("heading", { level: 1, name: "Money in & out" }),
    ).toBeInTheDocument();
    expect(await db.statement_imports.count()).toBe(1);
    expect(await db.entries.count()).toBe(4);
  });

  it("OFX skips column matching, masks the account number, anchors the balance, and finds the other side of a transfer", async () => {
    const user = userEvent.setup();
    const db0 = openDb("u1");
    await seedDefaults(db0);
    await db0.entries.add({
      id: "chk-payment",
      date: "2026-10-06",
      amount_cents: 120000,
      direction: "out",
      merchant: "PAYMENT TO CARD ••1173",
      clean_description: "PAYMENT TO CARD ••1173",
      raw_description: null,
      category_id: null,
      account_id: "acct-cash",
      source: "manual",
      receipt_id: null,
      import_id: null,
      is_transfer: false,
      transfer_pair_id: null,
      split_parent_id: null,
      is_recurring: false,
      created_at: "2026-10-06T00:00:00Z",
      updated_at: "2026-10-06T00:00:00Z",
    });
    const fake = await start();
    await user.upload(
      screen.getByLabelText(/Choose a statement file/),
      fileOf("card_oct.ofx", "application/x-ofx"),
    );
    expect(await screen.findByText("card_oct.ofx")).toBeInTheDocument();
    expect(
      screen.getByText(/^OFX statement · 2 transactions · .* · .*••1173$/),
    ).toBeInTheDocument();
    // The statement names its account: one tap makes it (October 19, 2026)
    await user.click(
      await screen.findByRole("button", { name: "+ New account: Rewards Bank ••1173 · Card" }),
    );
    await waitFor(async () =>
      expect((await openDb("u1").accounts.toArray()).find((a) => a.last4 === "1173")).toMatchObject(
        {
          label: "Rewards Bank Card",
          type: "credit_card",
          institution: "Rewards Bank",
        },
      ),
    );
    await waitFor(() =>
      expect(screen.getByRole("radio", { name: /Rewards Bank Card/ })).toBeChecked(),
    );
    await user.click(screen.getByRole("button", { name: "Read file" }));

    expect(
      await screen.findByRole("heading", { level: 1, name: "Review import" }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Match columns" })).toBeNull();
    const card = screen.getByRole("group", { name: "PAYMENT - THANK YOU: transfer?" });
    expect(within(card).getByRole("button", { name: "Yes, transfer" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(await screen.findByText(/Oct 6 · matches −\$1,200\.00 on Cash/)).toBeInTheDocument();
    await user.click(within(card).getByRole("button", { name: "No, income" }));
    expect(within(card).getByRole("button", { name: "No, income" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    const summary = screen.getByRole("region", { name: "Summary" });
    expect(summary).toHaveTextContent("Ending balance (Oct 8)−$312.45");
    expect(screen.getByText(/Account number masked to ••1173/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Import 2 transactions" }));
    expect(
      await screen.findByRole("heading", { level: 1, name: "Money in & out" }),
    ).toBeInTheDocument();

    const db = openDb("u1");
    const account = (await db.accounts.toArray()).find((a) => a.label === "Rewards Bank Card");
    expect(account).toMatchObject({
      type: "credit_card",
      last4: "1173",
      institution: "Rewards Bank",
    });
    const entries = await db.entries.toArray();
    expect(entries.find((e) => e.merchant.startsWith("NETFLIX"))).toMatchObject({
      category_id: "cat-subscriptions",
      direction: "out",
      amount_cents: 1499,
    });
    // Money in on a card is paying it off, never income (invariant 143).
    expect(entries.find((e) => e.merchant === "PAYMENT - THANK YOU")).toMatchObject({
      is_transfer: true,
      card_in: "payment",
      direction: "in",
    });
    expect(await db.balance_anchors.toArray()).toMatchObject([
      { balance_cents: -31245, as_of: "2026-10-08" },
    ]);
    expect(await db.statement_imports.toArray()).toMatchObject([
      { format: "ofx", period_start: "2026-10-01", period_end: "2026-10-08" },
    ]);
    expect(onlySessionReads(fake.calls)).toEqual([]);
  });

  it("a confirmed transfer marks both sides and links them, so neither counts as money in or out", async () => {
    const user = userEvent.setup();
    const db0 = openDb("u1");
    await seedDefaults(db0);
    await db0.entries.add({
      id: "chk-payment",
      date: "2026-10-06",
      amount_cents: 120000,
      direction: "out",
      merchant: "PAYMENT TO CARD ••1173",
      clean_description: "PAYMENT TO CARD ••1173",
      raw_description: null,
      category_id: "cat-other",
      account_id: "acct-cash",
      source: "manual",
      receipt_id: null,
      import_id: null,
      is_transfer: false,
      transfer_pair_id: null,
      split_parent_id: null,
      is_recurring: false,
      created_at: "2026-10-06T00:00:00Z",
      updated_at: "2026-10-06T00:00:00Z",
    });
    await start();
    await user.upload(
      screen.getByLabelText(/Choose a statement file/),
      fileOf("card_oct.ofx", "application/x-ofx"),
    );
    await user.click(
      await screen.findByRole("button", { name: "+ New account: Rewards Bank ••1173 · Card" }),
    );
    await waitFor(() =>
      expect(screen.getByRole("radio", { name: /Rewards Bank Card/ })).toBeChecked(),
    );
    await user.click(screen.getByRole("button", { name: "Read file" }));
    const card = await screen.findByRole("group", { name: "PAYMENT - THANK YOU: transfer?" });
    expect(within(card).getByRole("button", { name: "Yes, transfer" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await user.click(screen.getByRole("button", { name: "Import 2 transactions" }));
    expect(
      await screen.findByRole("heading", { level: 1, name: "Money in & out" }),
    ).toBeInTheDocument();

    const db = openDb("u1");
    const payment = (await db.entries.toArray()).find((e) => e.merchant === "PAYMENT - THANK YOU");
    expect(payment).toMatchObject({ is_transfer: true, transfer_pair_id: "chk-payment" });
    expect(await db.entries.get("chk-payment")).toMatchObject({
      is_transfer: true,
      category_id: null,
      transfer_pair_id: payment?.id,
    });
  });

  it("an import never offers a split part, a split parent, a pending row or an already paired row as the other side", async () => {
    installFakeApi({ session: readySession() });
    const base = {
      date: "2026-10-06",
      amount_cents: 120000,
      direction: "out" as const,
      merchant: "PAYMENT TO CARD",
      clean_description: "PAYMENT TO CARD",
      raw_description: null,
      category_id: "cat-other",
      account_id: "acct-cash",
      source: "manual" as const,
      receipt_id: null,
      import_id: null,
      is_transfer: false,
      transfer_pair_id: null,
      split_parent_id: null,
      is_recurring: false,
      created_at: "2026-10-06T00:00:00Z",
      updated_at: "2026-10-06T00:00:00Z",
    };
    const cases = {
      part: [
        { ...base, id: "parent", amount_cents: 5000 },
        { ...base, id: "part", split_parent_id: "parent" },
      ],
      parent: [
        { ...base, id: "parent" },
        { ...base, id: "part", amount_cents: 3000, split_parent_id: "parent" },
      ],
      pending: [{ ...base, id: "pending", pending: true }],
      paired: [{ ...base, id: "paired", transfer_pair_id: "elsewhere" }],
    };
    const row = {
      row: 1,
      date: "2026-10-07",
      description: "PAYMENT - THANK YOU",
      amount_cents: 120000,
      balance_cents: null,
    };
    for (const [name, entries] of Object.entries(cases)) {
      const db = openDb("u1");
      await db.entries.clear();
      await db.entries.bulkAdd(entries);
      const prepared = await prepareRows(db, "acct-card", [row]);
      expect({ name, match: prepared.rows[0]?.match ?? null }).toEqual({ name, match: null });
    }
    // The same row with a plain entry on the other side is offered
    const db = openDb("u1");
    await db.entries.clear();
    await db.entries.add({ ...base, id: "plain" });
    const prepared = await prepareRows(db, "acct-card", [row]);
    expect(prepared.rows[0]?.match?.entry_id).toBe("plain");
    // Marking by hand takes the same test, and never pairs from a part or a parent either
    const card = { ...base, account_id: "acct-card", direction: "in" as const };
    await db.entries.bulkAdd([
      { ...card, id: "card-parent", amount_cents: 5000 },
      { ...card, id: "card-part", split_parent_id: "card-parent" },
      { ...card, id: "card-whole", amount_cents: 120000, date: "2026-10-07" },
      { ...card, id: "card-whole-part", amount_cents: 100, split_parent_id: "card-whole" },
    ]);
    const part = await db.entries.get("card-part");
    const whole = await db.entries.get("card-whole");
    expect(part && (await findTransferPartner(db, part))).toBeNull();
    expect(whole && (await findTransferPartner(db, whole))).toBeNull();
    await db.entries.update("plain", { pending: true });
    await db.entries.delete("card-whole-part");
    expect(whole && (await findTransferPartner(db, whole))).toBeNull();
  });

  it("marking an entry a transfer by hand marks and pairs the matching other side", async () => {
    const user = userEvent.setup();
    const db = openDb("u1");
    await seedDefaults(db);
    const row = (
      id: string,
      direction: "in" | "out",
      account: string,
      date: string,
      cents = 50000,
    ) => ({
      id,
      date,
      amount_cents: cents,
      direction,
      merchant: id,
      clean_description: id,
      raw_description: null,
      category_id: null,
      account_id: account,
      source: "manual" as const,
      receipt_id: null,
      import_id: null,
      is_transfer: false,
      transfer_pair_id: null,
      split_parent_id: null,
      is_recurring: false,
      created_at: "2026-10-06T00:00:00Z",
      updated_at: "2026-10-06T00:00:00Z",
    });
    await db.accounts.add({
      id: "acct-save",
      label: "Savings",
      type: "savings",
      last4: "4410",
      institution: null,
      currency: "USD",
      created_at: "2026-10-01T00:00:00Z",
    });
    await db.entries.bulkAdd([
      row("move-out", "out", "acct-cash", "2026-10-06"),
      row("move-in", "in", "acct-save", "2026-10-07"), // the other side, a day later
      row("same-acct", "in", "acct-cash", "2026-10-06"), // same account: never the pair
      row("too-late", "in", "acct-save", "2026-10-20"), // past the 5 days
    ]);
    installFakeApi({ session: readySession() });
    renderApp("/entries/move-out");
    const transfer = await screen.findByRole("switch", { name: /Transfer between my accounts/ });
    await waitFor(() => expect(transfer).not.toBeChecked());
    await user.click(transfer);
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(async () =>
      expect(await db.entries.get("move-out")).toMatchObject({
        is_transfer: true,
        transfer_pair_id: "move-in",
      }),
    );
    expect(await db.entries.get("move-in")).toMatchObject({
      is_transfer: true,
      category_id: null,
      transfer_pair_id: "move-out",
    });
    expect(await db.entries.get("same-acct")).toMatchObject({ is_transfer: false });
    expect(await db.entries.get("too-late")).toMatchObject({ is_transfer: false });
  });

  it("marking a transfer with no other side recorded changes only that entry", async () => {
    const user = userEvent.setup();
    const db = openDb("u1");
    await seedDefaults(db);
    await db.entries.add({
      id: "alone",
      date: "2026-10-06",
      amount_cents: 7000,
      direction: "out",
      merchant: "To my other bank",
      clean_description: "To my other bank",
      raw_description: null,
      category_id: null,
      account_id: "acct-cash",
      source: "manual",
      receipt_id: null,
      import_id: null,
      is_transfer: false,
      transfer_pair_id: null,
      split_parent_id: null,
      is_recurring: false,
      created_at: "2026-10-06T00:00:00Z",
      updated_at: "2026-10-06T00:00:00Z",
    });
    installFakeApi({ session: readySession() });
    renderApp("/entries/alone");
    const transfer = await screen.findByRole("switch", { name: /Transfer between my accounts/ });
    await waitFor(() => expect(transfer).not.toBeChecked());
    await user.click(transfer);
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(async () =>
      expect(await db.entries.get("alone")).toMatchObject({
        is_transfer: true,
        transfer_pair_id: null,
      }),
    );
    expect(await db.entries.count()).toBe(1);
  });

  it("unmarking one side of a transfer in the editor puts the other side back too", async () => {
    const user = userEvent.setup();
    const db = openDb("u1");
    await seedDefaults(db);
    const side = (id: string, pair: string, direction: "in" | "out", account: string) => ({
      id,
      date: "2026-10-06",
      amount_cents: 120000,
      direction,
      merchant: id,
      clean_description: id,
      raw_description: null,
      category_id: null,
      account_id: account,
      source: "manual" as const,
      receipt_id: null,
      import_id: null,
      is_transfer: true,
      transfer_pair_id: pair,
      split_parent_id: null,
      is_recurring: false,
      created_at: "2026-10-06T00:00:00Z",
      updated_at: "2026-10-06T00:00:00Z",
    });
    await db.accounts.add({
      id: "acct-card",
      label: "Card",
      type: "credit_card",
      last4: "1173",
      institution: null,
      currency: "USD",
      created_at: "2026-10-01T00:00:00Z",
    });
    await db.entries.bulkAdd([
      side("pay-out", "pay-in", "out", "acct-cash"),
      side("pay-in", "pay-out", "in", "acct-card"),
    ]);
    installFakeApi({ session: readySession() });
    renderApp("/entries/pay-out");
    const transfer = await screen.findByRole("switch", { name: /Transfer between my accounts/ });
    await waitFor(() => expect(transfer).toBeChecked()); // the stored entry has loaded
    await user.click(transfer);
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(async () =>
      expect(await db.entries.get("pay-out")).toMatchObject({
        is_transfer: false,
        transfer_pair_id: null,
      }),
    );
    expect(await db.entries.get("pay-in")).toMatchObject({
      is_transfer: false,
      transfer_pair_id: null,
    });
  });

  it("deleting one side of a transfer lets the other side count again", async () => {
    const user = userEvent.setup();
    const db = openDb("u1");
    await seedDefaults(db);
    await db.accounts.add({
      id: "acct-card",
      label: "Card",
      type: "credit_card",
      last4: "1173",
      institution: null,
      currency: "USD",
      created_at: "2026-10-01T00:00:00Z",
    });
    const side = (id: string, pair: string, direction: "in" | "out", account: string) => ({
      id,
      date: "2026-10-06",
      amount_cents: 120000,
      direction,
      merchant: id,
      clean_description: id,
      raw_description: null,
      category_id: null,
      account_id: account,
      source: "manual" as const,
      receipt_id: null,
      import_id: null,
      is_transfer: true,
      transfer_pair_id: pair,
      split_parent_id: null,
      is_recurring: false,
      created_at: "2026-10-06T00:00:00Z",
      updated_at: "2026-10-06T00:00:00Z",
    });
    await db.entries.bulkAdd([
      side("del-out", "del-in", "out", "acct-cash"),
      side("del-in", "del-out", "in", "acct-card"),
    ]);
    installFakeApi({ session: readySession() });
    renderApp("/entries/del-out");
    await screen.findByRole("heading", { level: 1, name: "Edit entry" });
    await user.click(await screen.findByRole("button", { name: "Delete entry" }));
    await user.click(await screen.findByRole("button", { name: "Really delete this entry" }));
    await waitFor(async () => expect(await db.entries.get("del-out")).toBeUndefined());
    expect(await db.entries.get("del-in")).toMatchObject({
      is_transfer: false,
      transfer_pair_id: null,
    });
  });

  it("the + button offers an entry, a statement, and (later) a receipt", async () => {
    const user = userEvent.setup();
    installFakeApi({ session: readySession() });
    renderApp("/");
    await user.click(await screen.findByRole("button", { name: "Add entry or receipt" }));
    const sheet = await screen.findByRole("dialog", { name: "What do you want to add?" });
    expect(within(sheet).getByText("A photo, kept on this device")).toBeInTheDocument();
    await user.click(within(sheet).getByRole("button", { name: /A statement/ }));
    expect(
      await screen.findByRole("heading", { level: 1, name: "Import a statement" }),
    ).toBeInTheDocument();
  });
});

vi.mock("../../src/importers/pdf/extract.ts", async (importOriginal) => {
  const mod = await importOriginal<typeof import("../../src/importers/pdf/extract.ts")>();
  return {
    ...mod,
    // jsdom has no pdf.js runtime; the node test proves extraction on a real PDF
    extractLines: vi.fn(async () => [
      "First Example Bank",
      "Everyday Checking Account number ****4821",
      "Statement period 09/10/2026 - 10/09/2026",
      "Date Description Amount Balance",
      "09/12 DIRECT DEPOSIT ACME PAYROLL 2,600.00 3,814.22",
      "09/14 CORNER MKT #214 1234567890124821 -54.10 3,760.12",
      "10/02 CHECK 1041 -300.00 3,460.12",
      "Ending balance 3,460.12",
    ]),
  };
});

describe("PDF statement (fast-follow 2)", () => {
  it("a positions page with no total it can read says it's holdings, keeps the name, points to Net worth", async () => {
    vi.mocked(extractLines).mockResolvedValueOnce([
      "Portfolio Positions",
      "Positions",
      "Example Brokerage Individual",
      "Symbol Last price Quantity Cost basis",
      "Today's gain/loss Total gain/loss Current value % of account",
      "ABCD $10.00 5 $40.00",
      "EXAMPLE CORP +$1.00 +2.00%",
    ]);
    const user = userEvent.setup();
    const fake = await start();
    await user.upload(
      screen.getByLabelText(/Choose a statement file/),
      new File([new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d])], "Positions.pdf", {
        type: "application/pdf",
      }),
    );
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(
      "This lists investments, not money in and out. Qash reads bank and card statements.",
    );
    expect(within(alert).getByRole("link", { name: "Open Net worth" })).toHaveAttribute(
      "href",
      "/net-worth",
    );
    // Which file was refused stays on screen.
    expect(screen.getByText("Positions.pdf")).toBeInTheDocument();
    expect(
      screen.getByText("Investment holdings, not transactions · not imported"),
    ).toBeInTheDocument();
    expect(onlySessionReads(fake.calls)).toEqual([]);
    // Nothing was imported.
    expect(await openDb("u1").entries.count()).toBe(0);
  });

  it("Other takes the person's own word, asks for it when missing, and Net worth shows it", async () => {
    vi.mocked(extractLines).mockResolvedValueOnce([
      "Positions",
      "Symbol Quantity Market value % of account",
      "ABCD 5 $40.00",
      "Account total $900.00",
    ]);
    const user = userEvent.setup();
    await start();
    await user.upload(
      screen.getByLabelText(/Choose a statement file/),
      new File([new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d])], "Pension.pdf", {
        type: "application/pdf",
      }),
    );
    const card = await screen.findByRole("region", { name: "Found in this document" });
    expect(within(card).getByRole("radio", { name: "Investments" })).toBeChecked();
    expect(card).toHaveTextContent("Picked Investments: the document doesn't say which kind.");
    expect(within(card).queryByText(/^Account ••/)).toBeNull();
    expect(within(card).queryByLabelText("Your word for it")).toBeNull();
    await user.click(within(card).getByRole("radio", { name: "Other" }));
    await user.click(within(card).getByRole("button", { name: "Add to Net worth" }));
    expect(within(card).getByRole("alert")).toHaveTextContent("Name it in a word or two");
    expect(within(card).getByLabelText("Your word for it")).toHaveFocus();
    await user.type(within(card).getByLabelText("Your word for it"), "Pension");
    expect(card).toHaveTextContent("and kind (Pension)");
    await user.click(within(card).getByRole("button", { name: "Add to Net worth" }));
    expect(await screen.findByRole("heading", { level: 1, name: "Net worth" })).toBeInTheDocument();
    expect(await openDb("u1").net_worth_items.toArray()).toMatchObject([
      { group: "other_asset", own_kind: "Pension", value_cents: 90000 },
    ]);
    expect(await screen.findByText(/^Pension · As of/)).toBeInTheDocument();
  });

  it("an IRA positions page: its total, checked, goes to Net worth; the next one updates it", {
    timeout: 15_000,
  }, async () => {
    const positions = (total: string, day: string) => [
      "Portfolio Positions",
      "Positions",
      "Rollover IRA",
      "Brokerage: 123456789 · Routing number",
      `Overview As of ${day} 12:22 p.m. ET`,
      "Symbol Last price Quantity Cost basis",
      "Today's gain/loss Total gain/loss Current value % of account",
      "ABCD $10.00 5 $40.00",
      `Account total ${total}`,
    ];
    vi.mocked(extractLines).mockResolvedValueOnce(positions("$1,250.40", "Sep-03-2026"));
    const user = userEvent.setup();
    const fake = await start();
    const pdf = (name: string) =>
      // Each file's own bytes (the name inside), so two files are never the same file.
      new File([new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d]), name], name, {
        type: "application/pdf",
      });
    await user.upload(screen.getByLabelText(/Choose a statement file/), pdf("Positions.pdf"));
    const card = await screen.findByRole("region", { name: "Found in this document" });
    expect(
      screen.getByText("Investment account · total found · for Net worth"),
    ).toBeInTheDocument();
    expect(card).toHaveTextContent("An account's total of $1,250.40 as of Sep 3, 2026.");
    expect(within(card).getByLabelText("Name")).toHaveValue("Rollover IRA");
    expect(within(card).getByLabelText("What it's worth")).toHaveValue("1250.40");
    expect(within(card).getByRole("radio", { name: "Retirement" })).toBeChecked();
    // Which account, by its last four only, and why the kind was picked.
    expect(within(card).getByText("Account ••6789")).toHaveClass("doc-total__account");
    expect(card).toHaveTextContent("Picked Retirement because it says “Rollover IRA”.");
    // No account to pick and no Read file: this isn't a statement of transactions.
    expect(screen.queryByRole("button", { name: "Read file" })).toBeNull();
    // Never a dead button
    await user.clear(within(card).getByLabelText("Name"));
    await user.click(within(card).getByRole("button", { name: "Add to Net worth" }));
    expect(within(card).getByRole("alert")).toHaveTextContent("Give it a name");
    expect(within(card).getByLabelText("Name")).toHaveFocus();
    await user.type(within(card).getByLabelText("Name"), "Rollover IRA");
    await user.click(within(card).getByRole("button", { name: "Add to Net worth" }));

    expect(await screen.findByRole("heading", { level: 1, name: "Net worth" })).toBeInTheDocument();
    const db = openDb("u1");
    const items = await db.net_worth_items.toArray();
    expect(items).toMatchObject([
      {
        kind: "asset",
        group: "retirement",
        label: "Rollover IRA",
        value_cents: 125040,
        as_of: "2026-09-03",
        origin: "document",
        source: "manual",
      },
    ]);
    // Only these fields: never the account number or the holdings.
    expect(JSON.stringify(items)).not.toMatch(/123456789|6789|ABCD/);
    expect(await screen.findByText(/As of Sep 3, 2026 · from a document/)).toBeInTheDocument();
    expect(onlySessionReads(fake.calls).filter((c) => c.path !== "/api/billing")).toEqual([]);
    expect(JSON.stringify(fake.calls.map((c) => c.body ?? null))).not.toMatch(
      /1250|125040|Rollover/,
    );

    // A newer page updates the same account (a fresh screen, as when the person comes back).
    cleanup();
    renderApp("/import");
    // Coming back, the import screen lists what was added before.
    const added = await screen.findByRole("region", { name: "Added before" });
    expect(within(added).getByRole("list", { name: "Files added before" })).toHaveTextContent(
      /1Positions\.pdfSep 3, 2026 · added .*Net worth · Rollover IRA · \$1,250\.40 · Retirement/,
    );
    expect(within(added).getByRole("link", { name: "See them in Your documents" })).toHaveAttribute(
      "href",
      "/me/documents",
    );
    vi.mocked(extractLines).mockResolvedValueOnce(positions("$1,300.00", "Oct-01-2026"));
    await user.upload(
      (await screen.findAllByLabelText(/Choose a statement file/)).at(-1) as HTMLElement,
      pdf("Positions-oct.pdf"),
    );
    const next = (await screen.findAllByRole("region", { name: "Found in this document" })).at(
      -1,
    ) as HTMLElement;
    await user.click(await within(next).findByRole("button", { name: "Update “Rollover IRA”" }));
    await waitFor(async () =>
      expect(await db.net_worth_items.toArray()).toMatchObject([
        { label: "Rollover IRA", value_cents: 130000, as_of: "2026-10-01" },
      ]),
    );

    // The same file again says so, and that adding it updates the same line.
    cleanup();
    renderApp("/import");
    vi.mocked(extractLines).mockResolvedValueOnce(positions("$1,250.40", "Sep-03-2026"));
    await user.upload(
      (await screen.findAllByLabelText(/Choose a statement file/)).at(-1) as HTMLElement,
      pdf("Positions.pdf"),
    );
    // The same bytes: Same at once, and Keep what's there changes nothing.
    const same = await screen.findByRole("region", { name: "Same as before" });
    expect(same).toHaveTextContent(
      /This exact file was added on .*: Net worth · Rollover IRA · \$1,250\.40 · Retirement\. Nothing new in this file\./,
    );
    expect(screen.queryByRole("region", { name: "Found in this document" })).toBeNull();
    await user.click(within(same).getByRole("button", { name: "Keep what's there" }));
    expect(await screen.findByRole("heading", { level: 1, name: "Net worth" })).toBeInTheDocument();
    expect(await db.document_imports.count()).toBe(2);

    // Another file with the same total and date (downloaded again): the same total, and Add it
    // anyway goes on to the usual card.
    cleanup();
    renderApp("/import");
    vi.mocked(extractLines).mockResolvedValueOnce(positions("$1,300.00", "Oct-01-2026"));
    await user.upload(
      (await screen.findAllByLabelText(/Choose a statement file/)).at(-1) as HTMLElement,
      pdf("Positions (1).pdf"),
    );
    const again = await screen.findByRole("region", { name: "Same as before" });
    expect(again).toHaveTextContent(/The same total was added on .*\$1,300\.00/);
    await user.click(within(again).getByRole("button", { name: "Add it anyway" }));
    expect(
      await screen.findByRole("button", { name: "Update “Rollover IRA”" }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Added before" })).toBeNull();
  });

  it("several files: read one at a time, Do all adds what needs no question, Check does the rest", async () => {
    vi.mocked(extractLines).mockResolvedValueOnce([
      "Portfolio Positions",
      "Positions",
      "Rollover IRA",
      "Overview As of Sep-03-2026",
      "Symbol Last price Quantity Cost basis % of account",
      "ABCD $10.00 5 $40.00",
      "Account total $1,250.40",
    ]);
    const user = userEvent.setup();
    const fake = await start();
    const positions = new File(
      [new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d])],
      "Positions_250044484.pdf",
      {
        type: "application/pdf",
      },
    );
    await user.upload(screen.getByLabelText(/Choose a statement file/), [
      positions,
      fileOf("statement_oct.csv", "text/csv"),
      new File(["hello"], "broken.ofx", { type: "application/x-ofx" }),
    ]);
    const list = await screen.findByRole("list", { name: "Files picked" });
    await waitFor(() =>
      expect(screen.getByRole("region", { name: "Your files" })).toHaveTextContent("Ready"),
    );
    const rows = within(list).getAllByRole("listitem");
    expect(rows[0]).toHaveTextContent("Positions_••4484.pdf");
    expect(rows[0]).toHaveTextContent("As of Sep 3, 2026");
    expect(rows[0]).toHaveTextContent("Found · Rollover IRA · $1,250.40 · Retirement");
    expect(rows[1]).toHaveTextContent("statement_oct.csv");
    expect(rows[1]).toHaveTextContent("CSV · 4 rows · check to pick the account");
    expect(rows[2]).toHaveTextContent("Not read: no transactions found in it");
    expect(
      within(rows[2] as HTMLElement).getByRole("button", { name: "Remove" }),
    ).toBeInTheDocument();
    expect(screen.getByText(/1 need an account picked first/)).toBeInTheDocument();

    // Do all: the document goes to Net worth; the CSV waits for its check.
    await user.click(screen.getByRole("button", { name: "Do all 1" }));
    await waitFor(() => expect(rows[0]).toHaveTextContent("Rollover IRA, $1,250.40 → Net worth"));
    const db = openDb("u1");
    expect(await db.net_worth_items.toArray()).toMatchObject([
      { label: "Rollover IRA", value_cents: 125040 },
    ]);

    // Check the CSV: the usual steps, then back to the files.
    await user.click(within(rows[1] as HTMLElement).getByRole("button", { name: "Check" }));
    await user.click(await screen.findByRole("button", { name: "+ New account" }));
    await user.type(screen.getByLabelText("Account name"), "Everyday checking");
    await user.click(screen.getByRole("button", { name: "Add account" }));
    await user.click(screen.getByRole("button", { name: "Read file" }));
    await user.click(await screen.findByRole("button", { name: "Looks right" }));
    await user.click(await screen.findByRole("button", { name: "Import 4 transactions" }));
    const head = await screen.findByRole("region", { name: "Your files" });
    await waitFor(() => expect(head).toHaveTextContent("Done2 files added. 1 not added."));
    expect(screen.getByRole("list", { name: "Files picked" })).toHaveTextContent(
      "4 transactions → Everyday checking",
    );
    expect(screen.getByRole("link", { name: "Net worth" })).toHaveAttribute("href", "/net-worth");
    expect(screen.getByRole("link", { name: "Money in & out" })).toBeInTheDocument();
    expect(await db.entries.count()).toBe(4);
    // The names kept are masked; nothing of the files went anywhere.
    expect(JSON.stringify(await db.document_imports.toArray())).not.toMatch(/250044484/);
    expect(onlySessionReads(fake.calls)).toEqual([]);

    // The same two files again: each says Same, Do all has nothing to do, Add anyway undoes it.
    cleanup();
    renderApp("/import");
    vi.mocked(extractLines).mockResolvedValueOnce([
      "Portfolio Positions",
      "Positions",
      "Rollover IRA",
      "Overview As of Sep-03-2026",
      "Symbol Last price Quantity Cost basis % of account",
      "ABCD $10.00 5 $40.00",
      "Account total $1,250.40",
    ]);
    await user.upload(
      (await screen.findAllByLabelText(/Choose a statement file/)).at(-1) as HTMLElement,
      [positions, fileOf("statement_oct.csv", "text/csv")],
    );
    const second = await screen.findByRole("region", { name: "Your files" });
    await waitFor(() =>
      expect(second).toHaveTextContent(
        "SameAll of these were added before. Nothing new here. Tap Add anyway to add one again.",
      ),
    );
    const again = within(screen.getByRole("list", { name: "Files picked" })).getAllByRole(
      "listitem",
    );
    expect(again[0]).toHaveTextContent(
      /Same as added .* · Net worth · Rollover IRA · \$1,250\.40 · Retirement · Do all skips it/,
    );
    expect(again[1]).toHaveTextContent(
      /Same as added .* · Everyday checking · 4 transactions · Do all skips it/,
    );
    expect(screen.queryByRole("button", { name: /^Do all/ })).toBeNull();
    await user.click(within(again[0] as HTMLElement).getByRole("button", { name: "Add anyway" }));
    expect(again[0]).toHaveTextContent("Found · Rollover IRA · $1,250.40 · Retirement");
    expect(await screen.findByRole("button", { name: "Do all 1" })).toBeInTheDocument();
    expect(await db.entries.count()).toBe(4);
  });

  it("over the plan's count: the rest wait for the next batch, said up front", async () => {
    const user = userEvent.setup();
    await start();
    const many = Array.from(
      { length: 7 },
      (_, i) =>
        new File(["Date,Description,Amount\n2026-10-01,X,-1.00\n"], `m${i + 1}.csv`, {
          type: "text/csv",
        }),
    );
    await user.upload(screen.getByLabelText(/Choose a statement file/), many);
    // Private (the fake's plan) reads 5 at a time.
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "You picked 7 files. Private reads 5 files, 10 MB, at once. 2 wait for the next batch.",
    );
    const rows = within(screen.getByRole("list", { name: "Files picked" })).getAllByRole(
      "listitem",
    );
    expect(rows[5]).toHaveTextContent("Left for the next batch");
    expect(rows[6]).toHaveTextContent("Left for the next batch");
  });

  it("one file over 2 MB says so and keeps its name on screen", async () => {
    const user = userEvent.setup();
    await start();
    const big = new File(["x"], "Brokerage_annual.pdf", { type: "application/pdf" });
    Object.defineProperty(big, "size", { value: 3.4 * 1024 * 1024 });
    await user.upload(screen.getByLabelText(/Choose a statement file/), big);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "This file is 3.4 MB. The limit is 2 MB each. Download one month, or a CSV instead.",
    );
    expect(screen.getByText("Brokerage_annual.pdf")).toBeInTheDocument();
  });

  it("a mortgage statement: the principal owed, as a debt", async () => {
    vi.mocked(extractLines).mockResolvedValueOnce([
      "Example Home Lending",
      "Mortgage Statement",
      "Statement date 10/15/2026",
      "Loan number 0099887766",
      "Unpaid principal balance $312,450.77",
      "Amount due $2,104.10",
    ]);
    const user = userEvent.setup();
    await start();
    await user.upload(
      screen.getByLabelText(/Choose a statement file/),
      new File([new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d])], "mortgage.pdf", {
        type: "application/pdf",
      }),
    );
    const card = await screen.findByRole("region", { name: "Found in this document" });
    expect(card).toHaveTextContent("A balance owed of $312,450.77 as of Oct 15, 2026.");
    expect(within(card).getByRole("radio", { name: "Mortgage" })).toBeChecked();
    await user.click(within(card).getByRole("button", { name: "Add to Net worth" }));
    await screen.findByRole("heading", { level: 1, name: "Net worth" });
    const items = await openDb("u1").net_worth_items.toArray();
    expect(items).toMatchObject([
      { kind: "debt", group: "mortgage", label: "Mortgage", value_cents: 31245077 },
    ]);
    expect(JSON.stringify(items)).not.toMatch(/0099887766/);
  });

  it("reads a PDF on the device, skips column matching, imports with the template recorded; nothing is uploaded", async () => {
    const user = userEvent.setup();
    const fake = await start();
    await user.upload(
      screen.getByLabelText(/Choose a statement file/),
      new File([new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d])], "october.pdf", {
        type: "application/pdf",
      }),
    );
    expect(await screen.findByText("october.pdf")).toBeInTheDocument();
    expect(
      screen.getByText(
        /^PDF statement · 3 transactions · Sep 10, 2026 – Oct 9, 2026 · (.+ )?••4821$/,
      ),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("radio", { name: /Cash/ }));
    await user.click(screen.getByRole("button", { name: "Read file" }));
    expect(
      await screen.findByRole("heading", { level: 1, name: "Review import" }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Match columns" })).toBeNull();
    // The PDF's own check, said before anything is imported (October 22, 2026).
    expect(screen.getByText("The rows match the PDF's ending balance.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /Import 3/ }));
    await screen.findByRole("heading", { level: 1, name: "Money in & out" });

    const db = openDb("u1");
    const entries = await db.entries.toArray();
    expect(entries.map((e) => [e.date, e.merchant, e.direction, e.amount_cents]).sort()).toEqual([
      ["2026-09-12", "DIRECT DEPOSIT ACME PAYROLL", "in", 260000],
      ["2026-09-14", "CORNER MKT #••4821", "out", 5410],
      ["2026-10-02", "CHECK 1041", "out", 30000],
    ]);
    // Not turned on: no copy of the file is kept.
    expect(await db.files.count()).toBe(0);
    expect(await db.statement_imports.toArray()).toMatchObject([
      {
        format: "pdf",
        template_key: "generic_lines",
        rows_added: 3,
        period_start: "2026-09-10",
        period_end: "2026-10-09",
        ending_balance_cents: 346012,
      },
    ]);
    expect((await db.accounts.get("acct-cash"))?.last4).toBe("4821");
    expect(onlySessionReads(fake.calls)).toEqual([]);
  });
});

// Invariant 40: a statement's balance is anchored on its true last row, whatever order it lists.
describe("ending balance from a running-balance column", () => {
  const csv = (rows: string[]) => `Date,Description,Amount,Balance\n${rows.join("\n")}\n`;
  async function ending(text: string) {
    const db = openDb("u1");
    await seedDefaults(db);
    const parsed = await parseFile("s.csv", text);
    const table = parsed.csv as NonNullable<typeof parsed.csv>;
    const { rows } = await applyMapping(table, guessMapping(table), parseAmount);
    return (await prepareRows(db, "acct-cash", rows)).ending_balance;
  }
  const oldestFirst = [
    "2026-10-01,Deposit,1000.00,1000.00",
    "2026-10-03,Coffee,-5.00,995.00",
    "2026-10-03,Lunch,-20.00,975.00",
  ];

  it("oldest first, newest first and the same day listed either way all end on $975.00", async () => {
    const want = { cents: 97500, as_of: "2026-10-03" };
    expect(await ending(csv(oldestFirst))).toEqual(want);
    expect(await ending(csv([...oldestFirst].reverse()))).toEqual(want);
    const sameDay = ["2026-10-03,Coffee,-5.00,995.00", "2026-10-03,Lunch,-20.00,975.00"];
    expect(await ending(csv(sameDay))).toEqual(want);
    expect(await ending(csv([...sameDay].reverse()))).toEqual(want);
  });
});

import { addDays, iso, parseDate } from "@stackd/rules/dates";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  type Entry,
  openDb,
  type PayStub,
  type StackdDb,
  seedDefaults,
} from "../../src/data/db.ts";
import { todayIso } from "../../src/lib/format.ts";
import { installFakeApi, readySession } from "../fakeApi.ts";
import { renderApp } from "../render.tsx";

// jsdom has no pdf.js: the reader itself is tested on real PDFs in paystub-reader.test.ts.
const readPdf = vi.hoisted(() => vi.fn());
vi.mock("../../src/importers/paystub.ts", async (actual) => ({
  ...(await actual<typeof import("../../src/importers/paystub.ts")>()),
  readPayStubPdf: readPdf,
}));

/**
 * Paycheck P.2 (owner, December 7, 2026): type the stub once, take-home checked against the
 * deposit, the breakdown, a changed paycheck asked once, and two stubs compared. Made-up pay.
 */
const stamp = "2026-01-01T12:00:00Z";
let n = 0;
const ago = (days: number) => iso(addDays(parseDate(todayIso()), -days));

function pay(daysAgo: number, cents: number): Entry {
  n += 1;
  return {
    id: `p${n}`,
    date: ago(daysAgo),
    amount_cents: cents,
    direction: "in",
    merchant: "ACME CORP PAYROLL",
    clean_description: "ACME CORP PAYROLL",
    raw_description: "ACME CORP PAYROLL",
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

const DESIGN = [
  { label: "Federal tax", group: "taxes", cents: 22250 },
  { label: "State tax", group: "taxes", cents: 10800 },
  { label: "Social Security", group: "taxes", cents: 18600 },
  { label: "Medicare", group: "taxes", cents: 4350 },
  { label: "401(k)", group: "retirement", cents: 18000 },
  { label: "Health", group: "health", cents: 9600 },
  { label: "Dental", group: "health", cents: 2400 },
] as PayStub["lines"];

function stub(over: Partial<PayStub>): PayStub {
  n += 1;
  return {
    id: `s${n}`,
    employer: "ACME CORP PAYROLL",
    pay_date: ago(16),
    gross_cents: 300000,
    lines: DESIGN,
    net_cents: 214000,
    entry_id: null,
    source: "typed",
    created_at: stamp,
    updated_at: stamp,
    ...over,
  };
}

describe("Paycheck: the pay stub", () => {
  let db: StackdDb;
  beforeEach(async () => {
    n = 0;
    db = openDb("u1");
    await seedDefaults(db);
    installFakeApi({ session: readySession() });
  });

  it("typed once: take-home is worked out, matches the deposit, and the breakdown shows", async () => {
    await db.entries.bulkAdd([58, 44, 30, 16, 2].map((d) => pay(d, 214000)));
    const user = userEvent.setup();
    renderApp("/paycheck");
    const start = await screen.findByRole("group", { name: "Where the rest went" });
    await user.click(within(start).getByRole("button", { name: "Type my pay stub" }));

    await user.type(await screen.findByLabelText("Earned, before anything comes out"), "3000");
    const out = screen.getByRole("group", { name: "What comes out" });
    const typed: Array<[string, string]> = [
      ["Federal tax", "222.50"],
      ["State tax", "108"],
      ["Social Security", "186"],
      ["Medicare", "43.50"],
      ["401(k)", "180"],
      ["Health", "96"],
    ];
    for (const [label, amount] of typed)
      await user.type(
        within(out).getByLabelText(new RegExp(`^${label.replace(/[()]/g, "\\$&")}`)),
        amount,
      );
    await user.click(within(out).getByRole("button", { name: "+ Dental" }));
    await user.type(within(out).getByLabelText(/^Dental/), "24");

    const home = screen.getByRole("group", { name: "Take-home" });
    await waitFor(() => expect(home).toHaveTextContent("$2,140.00"));
    expect(home).toHaveTextContent(/✓ Matches your .* deposit/);
    await user.click(screen.getByRole("button", { name: "Save my paycheck" }));

    const where = await screen.findByRole("group", { name: "Where it went" });
    expect(where).toHaveTextContent("71% reached you");
    expect(where).toHaveTextContent("$3,000 earned → $2,140 in your bank.");
    expect(where).toHaveTextContent(
      "TaxesFederal tax $222.50 · State tax $108 · Social Security $186 · Medicare $43.50$560.00",
    );
    expect(where).toHaveTextContent(/Same as your .* stub\./);
    const [saved] = await db.pay_stubs.toArray();
    expect(saved?.net_cents).toBe(214000);
    expect(saved?.entry_id).toBe("p5");
  });

  it("Save with nothing earned says what's missing and moves there", async () => {
    await db.entries.bulkAdd([58, 44, 30, 16, 2].map((d) => pay(d, 214000)));
    const user = userEvent.setup();
    renderApp("/paycheck/stub");
    await user.click(await screen.findByRole("button", { name: "Save my paycheck" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Add what you earned.");
    expect(document.activeElement).toBe(screen.getByLabelText("Earned, before anything comes out"));
  });

  it("a changed paycheck is asked once; It's fine stops asking", async () => {
    await db.entries.bulkAdd([...[58, 44, 30, 16].map((d) => pay(d, 214000)), pay(2, 209400)]);
    await db.pay_stubs.add(stub({}));
    const user = userEvent.setup();
    renderApp("/paycheck");
    const ask = await screen.findByRole("group", { name: "Your paycheck changed" });
    expect(ask).toHaveTextContent("−$46");
    await user.click(within(ask).getByRole("button", { name: "It's fine" }));
    await waitFor(() =>
      expect(screen.queryByRole("group", { name: "Your paycheck changed" })).toBeNull(),
    );
    expect((await db.settings.get("paycheck.ok"))?.value).toBe("p5");
    expect(screen.getByRole("group", { name: "Where it went" })).toHaveTextContent(
      /From your .* stub\./,
    );
  });

  it("a newer stub starts from the last one, and the screen names what moved and its year", async () => {
    await db.entries.bulkAdd([...[58, 44, 30, 16].map((d) => pay(d, 214000)), pay(2, 209400)]);
    await db.pay_stubs.add(stub({}));
    const user = userEvent.setup();
    renderApp("/paycheck/stub");
    const health = await screen.findByLabelText(/^Health/);
    await waitFor(() => expect(health).toHaveValue("96.00"));
    await user.clear(health);
    await user.type(health, "142");
    const home = screen.getByRole("group", { name: "Take-home" });
    await waitFor(() => expect(home).toHaveTextContent("$2,094.00"));
    expect(home).toHaveTextContent(/✓ Matches/);
    await user.click(screen.getByRole("button", { name: "Save my paycheck" }));

    const moved = await screen.findByRole("group", { name: "What changed" });
    expect(moved).toHaveTextContent("Health up $46");
    expect(moved).toHaveTextContent("That's $1,196 a year. Everything else is the same.");
    expect(screen.queryByRole("group", { name: "Your paycheck changed" })).toBeNull();
  });

  it("Use it as my pay puts the stub's take-home into Budget's pay", async () => {
    await db.entries.bulkAdd([58, 44, 30, 16, 2].map((d) => pay(d, 214000)));
    await db.pay_stubs.add(stub({ pay_date: ago(2) }));
    const user = userEvent.setup();
    renderApp("/paycheck");
    const where = await screen.findByRole("group", { name: "Where it went" });
    await user.click(within(where).getByRole("button", { name: "Use $2,140 as my pay" }));
    await waitFor(async () =>
      expect((await db.settings.get("pay"))?.value).toMatchObject({
        amount_cents: 214000,
        frequency: "biweekly",
      }),
    );
  });

  it("a stub PDF fills the form to check; saved as read, with the year to date", async () => {
    await db.entries.bulkAdd([58, 44, 30, 16, 2].map((d) => pay(d, 214000)));
    readPdf.mockResolvedValue({
      pay_date: ago(2),
      gross_cents: 300000,
      net_cents: 214000,
      ytd_gross_cents: 6900000,
      ytd_net_cents: 4922000,
      lines: DESIGN.map((l) => ({ ...l, ytd_cents: l.cents * 23 })),
    });
    const user = userEvent.setup();
    renderApp("/paycheck");
    const start = await screen.findByRole("group", { name: "Where the rest went" });
    const file = new File([new Uint8Array([37, 80, 68, 70])], "stub.pdf", {
      type: "application/pdf",
    });
    await user.upload(within(start).getByLabelText(/Add your pay stub/), file);

    expect(await screen.findByRole("status")).toHaveTextContent("Read from your stub.");
    expect(screen.getByLabelText(/^Dental/)).toHaveValue("24.00");
    const home = screen.getByRole("group", { name: "Take-home" });
    await waitFor(() => expect(home).toHaveTextContent(/✓ Matches/));
    await user.click(screen.getByRole("button", { name: "Save my paycheck" }));
    await screen.findByRole("group", { name: "Where it went" });
    const [saved] = await db.pay_stubs.toArray();
    expect(saved).toMatchObject({ source: "pdf", ytd_gross_cents: 6900000, pay_date: ago(2) });
    expect(saved?.lines[0]).toMatchObject({ label: "Federal tax", ytd_cents: 22250 * 23 });
  });

  it("a PDF that isn't a stub says so and leaves typing open", async () => {
    await db.entries.bulkAdd([58, 44, 30, 16, 2].map((d) => pay(d, 214000)));
    readPdf.mockResolvedValue(null);
    const user = userEvent.setup();
    renderApp("/paycheck/stub");
    const file = new File([new Uint8Array([37, 80, 68, 70])], "x.pdf", { type: "application/pdf" });
    await user.upload(await screen.findByLabelText(/Read it from a PDF/), file);
    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn't read this stub.");
    expect(screen.getByLabelText("Earned, before anything comes out")).toHaveValue("");
  });

  it("a reader that fails to load is tried once more; a file pdf.js refuses is said plainly", async () => {
    await db.entries.bulkAdd([58, 44, 30, 16, 2].map((d) => pay(d, 214000)));
    readPdf
      .mockReset()
      .mockRejectedValueOnce(new TypeError("Failed to fetch dynamically imported module"))
      .mockResolvedValueOnce({
        pay_date: ago(2),
        gross_cents: 300000,
        net_cents: 214000,
        ytd_gross_cents: null,
        ytd_net_cents: null,
        lines: DESIGN.map((l) => ({ ...l, ytd_cents: null })),
      });
    const user = userEvent.setup();
    renderApp("/paycheck/stub");
    const pdf = () =>
      new File([new Uint8Array([37, 80, 68, 70])], "s.pdf", { type: "application/pdf" });
    await user.upload(await screen.findByLabelText(/Read it from a PDF/), pdf());
    expect(await screen.findByRole("status")).toHaveTextContent("Read from your stub.");
    expect(readPdf).toHaveBeenCalledTimes(2);

    readPdf.mockReset().mockRejectedValue(new Error("Invalid PDF structure"));
    renderApp("/paycheck/stub");
    await user.upload(await screen.findByLabelText(/Read it from a PDF/), pdf());
    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn't open this file.");
    expect(readPdf).toHaveBeenCalledTimes(1);
  });
});

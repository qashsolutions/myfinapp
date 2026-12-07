import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it } from "vitest";
import { recordDeletion } from "../../src/data/backup/snapshot.ts";
import { type Account, openDb, type StackdDb } from "../../src/data/db.ts";
import { DEFAULT_CATEGORIES } from "../../src/data/defaults.ts";
import { unlinkAccounts } from "../../src/features/linking/linking.ts";
import {
  keepInvestments,
  keepLoans,
  linkedDebtId,
  linkedHoldingId,
  pullCards,
} from "../../src/features/linking/sync.ts";
import { installFakeApi, readySession } from "../fakeApi.ts";
import { renderApp } from "../render.tsx";

// Loans and investments from a linked bank (December 6, 2026; owner: "a complete picture").
const NOW = new Date("2026-12-06T15:00:00Z");
const CHECKING: Account = {
  id: "acct-chk",
  label: "Checking",
  type: "checking",
  last4: "0000",
  institution: "First Platypus Bank",
  currency: "USD",
  created_at: "2026-09-01T00:00:00Z",
  linked: { connection_id: "bc1", account_id: "acc-chk" },
};
const MORTGAGE = {
  account_id: "acc-mtg",
  name: "Home Loan",
  mask: "8888",
  kind: "mortgage",
  balance_cents: 24500000,
  apr_bps: 612,
  payment_cents: 185000,
  due_date: "2026-12-15",
  payoff_date: "2052-01-01",
};
const AUTO = {
  account_id: "acc-car",
  name: "Auto Loan",
  mask: "6666",
  kind: "auto",
  balance_cents: 950000,
  apr_bps: null,
  payment_cents: null,
  due_date: null,
  payoff_date: null,
};
const K401 = {
  account_id: "acc-401k",
  name: "Company 401(k)",
  mask: "1111",
  kind: "retirement",
  balance_cents: 8800000,
};

describe("linked loans and investments", () => {
  let db: StackdDb;
  beforeEach(async () => {
    db = openDb("u1");
    await db.categories.bulkPut(DEFAULT_CATEGORIES);
    await db.accounts.put(CHECKING);
  });

  it("each refresh brings loans as debts and investment values into Net worth", async () => {
    const api = installFakeApi({ session: readySession() });
    api.linking.connections.push({
      id: "bc1",
      institution_name: "First Platypus Bank",
      created_at: "2026-10-01T00:00:00Z",
      status: "ok",
      updates_available: false,
      last_synced_at: null,
    });
    api.linking.loans.bc1 = [MORTGAGE, AUTO];
    api.linking.investments.bc1 = [K401];
    // A bank with no card on this device still brings its loans and investments
    await pullCards(db, "bc1", NOW);
    const mtg = await db.debts.get(linkedDebtId("acc-mtg"));
    expect(mtg).toMatchObject({
      label: "Home Loan ••8888",
      balance_cents: 24500000,
      apr_bps: 612,
      min_payment_cents: 185000,
      kind: "loan",
      loan_kind: "mortgage",
      rate_missing: false,
      linked: { connection_id: "bc1", account_id: "acc-mtg" },
    });
    // No rate from the bank: never 0% as if known; the person adds it once
    expect(await db.debts.get(linkedDebtId("acc-car"))).toMatchObject({ rate_missing: true });
    expect(await db.net_worth_items.get(linkedHoldingId("acc-401k"))).toMatchObject({
      group: "retirement",
      value_cents: 8800000,
      origin: "linked",
      included: true,
    });
  });

  it("updates the same rows, keeps the person's rate and choices, and never revives a removed one", async () => {
    await keepLoans(db, "bc1", [AUTO], NOW);
    const id = linkedDebtId("acc-car");
    // The person adds the rate the bank didn't send
    await db.debts.update(id, { apr_bps: 749, rate_missing: false });
    await keepLoans(db, "bc1", [{ ...AUTO, balance_cents: 900000 }], NOW);
    expect(await db.debts.get(id)).toMatchObject({
      apr_bps: 749,
      rate_missing: false,
      balance_cents: 900000,
    });
    await keepInvestments(db, "bc1", [K401], NOW);
    await db.net_worth_items.update(linkedHoldingId("acc-401k"), { included: false });
    await keepInvestments(db, "bc1", [{ ...K401, balance_cents: 9000000 }], NOW);
    expect(await db.net_worth_items.get(linkedHoldingId("acc-401k"))).toMatchObject({
      included: false,
      value_cents: 9000000,
    });
    // Removed by the person: stays removed
    await db.debts.delete(id);
    await recordDeletion(db, "debts", [id]);
    await keepLoans(db, "bc1", [AUTO], NOW);
    expect(await db.debts.get(id)).toBeUndefined();
  });

  it("a loan overpaid or with no balance, and a holding with none, never become nonsense", async () => {
    await keepLoans(
      db,
      "bc1",
      [
        { ...AUTO, account_id: "acc-over", balance_cents: -5000 },
        { ...AUTO, account_id: "acc-none", balance_cents: null },
      ],
      NOW,
    );
    expect((await db.debts.get(linkedDebtId("acc-over")))?.balance_cents).toBe(0);
    expect(await db.debts.get(linkedDebtId("acc-none"))).toBeUndefined();
    await keepInvestments(db, "bc1", [{ ...K401, balance_cents: null }], NOW);
    expect(await db.net_worth_items.get(linkedHoldingId("acc-401k"))).toBeUndefined();
  });

  it("Disconnect keeps them as the person's own, no longer updated", async () => {
    await keepLoans(db, "bc1", [MORTGAGE], NOW);
    await keepInvestments(db, "bc1", [K401], NOW);
    await unlinkAccounts(db, "bc1");
    expect((await db.debts.get(linkedDebtId("acc-mtg")))?.linked).toBeNull();
    const held = await db.net_worth_items.get(linkedHoldingId("acc-401k"));
    expect(held?.linked).toBeNull();
    expect(held?.value_cents).toBe(8800000);
  });

  it("Debt payoff asks for a missing rate and plans the loan only once it has one", async () => {
    installFakeApi({ session: readySession() });
    await keepLoans(db, "bc1", [MORTGAGE, AUTO], NOW);
    renderApp("/bills?tab=debt");
    const ask = await screen.findByRole("group", { name: "Auto Loan ••6666 needs a rate" });
    expect(ask).toHaveTextContent("Your bank didn't send Auto Loan ••6666's rate.");
    const list = await screen.findByRole("list", { name: /Debts,/ });
    await waitFor(() => expect(list).toHaveTextContent("Home Loan ••8888"));
    expect(list).not.toHaveTextContent("Auto Loan");
    await userEvent.click(within(ask).getByRole("button", { name: "Add the rate" }));
    const apr = await screen.findByLabelText("APR %");
    expect((apr as HTMLInputElement).value).toBe(""); // never a pre-filled 0%
  });

  it("Net worth shows the 401(k) under Retirement, from your bank", async () => {
    installFakeApi({ session: readySession() });
    await keepInvestments(db, "bc1", [K401], NOW);
    renderApp("/net-worth");
    expect(await screen.findByText("Company 401(k) ••1111")).toBeTruthy();
    expect(await screen.findByText(/· from your bank/)).toBeTruthy();
  });
});

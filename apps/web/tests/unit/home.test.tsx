import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import type { GroupSummary } from "../../src/data/api.ts";
import { type Entry, openDb, seedDefaults } from "../../src/data/db.ts";
import { addGoalEvent, moveMoney } from "../../src/features/goals/useGoals.ts";
import {
  ChallengeHomeCard,
  challengeDay,
  daysLeftInMonth,
} from "../../src/features/home/HomeCards.tsx";
import { installFakeApi, readySession } from "../fakeApi.ts";
import { renderApp } from "../render.tsx";
import { setViewportWidth } from "../setup.ts";

const TODAY = new Date("2026-10-10T12:00:00");

function entry(
  id: string,
  date: string,
  cents: number,
  merchant: string,
  direction: "in" | "out" = "out",
): Entry {
  return {
    id,
    date,
    amount_cents: cents,
    direction,
    merchant,
    clean_description: merchant.toUpperCase(),
    raw_description: null,
    category_id: direction === "out" ? "cat-shopping" : "cat-paycheck",
    account_id: "acct-cash",
    source: "manual",
    receipt_id: null,
    import_id: null,
    is_transfer: false,
    transfer_pair_id: null,
    split_parent_id: null,
    is_recurring: false,
    created_at: `${date}T00:00:00Z`,
    updated_at: `${date}T00:00:00Z`,
  };
}

async function seedPayAndBudget() {
  const db = openDb("u1");
  await seedDefaults(db);
  await db.settings.put({
    key: "pay",
    value: {
      amount_cents: 240000,
      frequency: "biweekly",
      next_payday: "2026-10-10",
      monthly_cents: 520000,
    },
    updated_at: "2026-10-01T00:00:00Z",
  });
  await db.budgets.add({
    id: "b-oct",
    month: "2026-10",
    method: "50_30_20",
    take_home_cents: 520000,
    created_at: "2026-10-01T00:00:00Z",
    updated_at: "2026-10-01T00:00:00Z",
  });
  await db.goals.add({
    id: "jar-ef",
    kind: "save",
    title: "Emergency fund",
    target_cents: 100000,
    target_days: null,
    label: null,
    category_id: null,
    start_date: "2026-10-01",
    end_date: null,
    baseline_cents: null,
    group_id: null,
    status: "active",
    created_at: "2026-10-01T00:00:00Z",
    updated_at: "2026-10-01T00:00:00Z",
  });
  return db;
}

describe("Home", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(TODAY);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("says whether you spent less than you got, shows set aside, and nudges on payday with one tap", async () => {
    const user = userEvent.setup();
    const db = await seedPayAndBudget();
    await db.entries.bulkAdd([
      entry("p1", "2026-10-02", 240000, "ACME PAYROLL", "in"),
      entry("p2", "2026-10-09", 240000, "ACME PAYROLL", "in"),
      entry("r1", "2026-10-01", 165000, "Rent"),
      entry("s1", "2026-10-05", 266000, "Shopping"),
    ]);
    installFakeApi({ session: readySession() });
    renderApp("/");
    await screen.findByRole("navigation", { name: "Primary" });

    const hero = await screen.findByRole("link", { name: "Kept this month, open Money in & out" });
    await waitFor(() =>
      expect(hero).toHaveTextContent("Got $4,800.00 · Spent $4,310.00 · Kept $490.00"),
    );
    await waitFor(() =>
      expect(within(hero).getByRole("status")).toHaveTextContent("You spent less than you earned"),
    );
    // The old spend meter repeated the Out bar and is gone (owner, October 19, 2026).
    expect(within(hero).queryByRole("progressbar")).toBeNull();

    // Save target: 20% of $5,200 take-home = $1,040
    const aside = screen.getByRole("link", { name: "Set aside this month, open Goals" });
    // Nothing set aside yet: a plain "Not yet", never a green Saved at $0 (owner, November 17,
    // 2026), and never the same "Start" as every other empty card (round 8, November 30, 2026)
    await waitFor(() =>
      expect(aside).toHaveTextContent("$0.00 of $1,040.00 · 0 of 1 payday so far"),
    );
    expect(within(aside).getByText("Not yet")).toHaveClass("word--plain");
    expect(within(aside).queryByText("Saved")).toBeNull();

    // Payday today: 20% of the $2,400 paycheck
    const move = await screen.findByRole("region", {
      name: "Payday. Set aside $480.00 before it goes.",
    });
    await user.click(within(move).getByRole("button", { name: "Log $480.00 set aside" }));
    await waitFor(() =>
      expect(aside).toHaveTextContent("$480.00 of $1,040.00 · 1 of 1 payday so far"),
    );
    expect(within(aside).getByText("Saved")).toHaveClass("word--good");
    const events = await db.goal_events.toArray();
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      goal_id: "jar-ef",
      type: "deposit",
      amount_cents: 48000,
      date: "2026-10-10",
    });
    // Then the starter fund is the next move: $1,000 − $480
    const next = await screen.findByRole("region", { name: "Build your $1K starter fund" });
    expect(next).toHaveTextContent("$520.00 to go");
  });

  it("money moved out of a jar leaves Home's saved and set aside, like on the goal screen", async () => {
    const db = await seedPayAndBudget();
    await db.settings.update("pay", {
      value: {
        amount_cents: 240000,
        frequency: "biweekly",
        next_payday: "2026-10-16",
        monthly_cents: 520000,
      },
    });
    await db.goals.add({
      id: "jar-trip",
      kind: "save",
      title: "Trip",
      target_cents: 200000,
      target_days: null,
      label: null,
      category_id: null,
      start_date: "2026-10-01",
      end_date: null,
      baseline_cents: null,
      group_id: null,
      status: "active",
      created_at: "2026-10-01T00:00:00Z",
      updated_at: "2026-10-01T00:00:00Z",
    });
    await addGoalEvent(db, "jar-ef", "deposit", "2026-10-03", 60000);
    await moveMoney(db, "jar-ef", "jar-trip", 50000, "2026-10-05");
    installFakeApi({ session: readySession() });
    renderApp("/");
    // $600 put in; the $500 move is not new money set aside
    const aside = await screen.findByRole("link", { name: "Set aside this month, open Goals" });
    await waitFor(() => expect(aside).toHaveTextContent("$600.00 of $1,040.00"));
    // The emergency jar holds $100 after the move: $1,000 − $100
    const next = await screen.findByRole("region", { name: "Build your $1K starter fund" });
    expect(next).toHaveTextContent("$900.00 to go");
  });

  it("on a computer, Next 30 days and Budget sit in the side pane so the panes balance (round 8)", async () => {
    setViewportWidth(1280);
    await seedPayAndBudget();
    installFakeApi({ session: readySession() });
    renderApp("/");
    const budget = await screen.findByRole("link", { name: "Open Budget" });
    const next30 = await screen.findByRole("link", { name: "Open the next 30 days" });
    expect(budget.closest(".pane--side")).not.toBeNull();
    expect(next30.closest(".pane--side")).not.toBeNull();
    // The rest stays in the main pane, and Recent entries stays in the side pane under them
    expect(
      screen.getByRole("link", { name: /Kept this month|This month/ }).closest(".pane--main"),
    ).not.toBeNull();
  });

  it("on a phone, Next 30 days and Budget stay in the one column", async () => {
    await seedPayAndBudget();
    installFakeApi({ session: readySession() });
    renderApp("/");
    const budget = await screen.findByRole("link", { name: "Open Budget" });
    expect(budget.closest(".pane--main")).not.toBeNull();
  });

  it("what the person set up leads Home: Budget and Jars each with a word, a line and a picture", async () => {
    const db = await seedPayAndBudget();
    await db.entries.bulkAdd([entry("e1", "2026-10-03", 20000, "Shoes")]);
    await addGoalEvent(db, "jar-ef", "deposit", "2026-10-05", 25000);
    installFakeApi({ session: readySession() });
    renderApp("/");
    const budget = await screen.findByRole("link", { name: "Open Budget" });
    // 50/30/20 of $5,200: needs $2,600 + wants $1,560 = $4,160 to spend, $200 of wants used.
    // "left of plan", so it never reads as the hero's "kept" (round 8, November 30, 2026)
    await waitFor(() => expect(budget).toHaveTextContent("$3,960.00 left of plan · 22 days to go"));
    expect(budget).toHaveTextContent("On track");
    expect(budget.querySelector(".bucket-bars")).not.toBeNull();

    const jars = screen.getByRole("region", { name: "Jars · 1" });
    // The word follows the jar's progress, which loads a moment after the card.
    await waitFor(() => expect(jars).toHaveTextContent(/^Jars · 1Saving/));
    expect(within(jars).getByRole("list", { name: "Your top jars" })).toHaveTextContent(
      "Emergency fund",
    );
    await waitFor(() => expect(jars).toHaveTextContent("25%"));
    expect(within(jars).getByRole("link", { name: "Open Goals" })).toBeInTheDocument();

    // Right after This month, before Where it went and the rest (which draws a moment later).
    const at = (prefix: string) =>
      [...document.querySelectorAll("main h2")]
        .map((h) => h.textContent ?? "")
        .findIndex((t) => t.startsWith(prefix));
    await waitFor(() => expect(at("Where it went")).toBeGreaterThan(-1));
    expect(at("Budget")).toBeLessThan(at("Jars"));
    expect(at("Jars")).toBeLessThan(at("Where it went"));
  });

  it("never shows a green word before there is progress: each card says its own plain state", async () => {
    await seedPayAndBudget();
    installFakeApi({ session: readySession() });
    renderApp("/");
    const jars = await screen.findByRole("region", { name: "Jars · 1" });
    expect(within(jars).getByText("Empty")).toHaveClass("word--plain");
    expect(jars).toHaveTextContent("Nothing in yet · tap a jar to add");
    expect(within(jars).queryByText("Saving")).toBeNull();

    const group = {
      id: "g1",
      name: "October save",
      start_date: "2026-10-01",
      end_date: "2026-10-31",
      my_progress_bps: 0,
    } as GroupSummary;
    const { rerender } = render(
      <MemoryRouter>
        <ChallengeHomeCard group={group} today="2026-10-10" />
      </MemoryRouter>,
    );
    const card = screen.getByRole("link", { name: "Open challenge October save" });
    expect(within(card).getByText("Not yet")).toHaveClass("word--plain");
    rerender(
      <MemoryRouter>
        <ChallengeHomeCard group={{ ...group, my_progress_bps: 2500 }} today="2026-10-10" />
      </MemoryRouter>,
    );
    expect(within(card).getByText("Saving")).toHaveClass("word--good");
    // Its last day says so, and a finished one says Ended, whatever the percent
    rerender(
      <MemoryRouter>
        <ChallengeHomeCard group={group} today="2026-10-31" />
      </MemoryRouter>,
    );
    expect(within(card).getByText("Last day")).toBeInTheDocument();
    rerender(
      <MemoryRouter>
        <ChallengeHomeCard group={{ ...group, my_progress_bps: 2500 }} today="2026-11-01" />
      </MemoryRouter>,
    );
    expect(within(card).getByText("Ended")).toBeInTheDocument();
    rerender(
      <MemoryRouter>
        <ChallengeHomeCard group={{ ...group, my_progress_bps: 10000 }} today="2026-11-01" />
      </MemoryRouter>,
    );
    expect(within(card).getByText("Reached")).toHaveClass("word--good");
  });

  it("counts the days left in a month and a challenge's day", () => {
    expect(daysLeftInMonth("2026-10-10")).toBe(22);
    expect(daysLeftInMonth("2026-02-28")).toBe(1);
    expect(challengeDay("2026-10-10", "2026-10-08", "2026-10-14")).toEqual([3, 7]);
    expect(challengeDay("2026-10-01", "2026-10-08", "2026-10-14")).toEqual([1, 7]);
    expect(challengeDay("2026-10-20", "2026-10-08", "2026-10-14")).toEqual([7, 7]);
  });

  it("says when you spent more than you got, and asks for pay when none is set", async () => {
    const db = openDb("u1");
    await seedDefaults(db);
    await db.entries.bulkAdd([
      entry("p1", "2026-10-02", 300000, "ACME PAYROLL", "in"),
      entry("s1", "2026-10-05", 321000, "Shopping"),
    ]);
    installFakeApi({ session: readySession() });
    renderApp("/");
    const hero = await screen.findByRole("link", { name: "Kept this month, open Money in & out" });
    await waitFor(() =>
      expect(within(hero).getByRole("status")).toHaveTextContent("You spent more than you earned"),
    );
    expect(await screen.findByRole("region", { name: "Set your monthly pay" })).toBeInTheDocument();
    // No pay and no jar yet: no empty "Set aside $0.00" card; the setup checklist instead
    expect(screen.queryByRole("link", { name: "Set aside this month, open Goals" })).toBeNull();
    expect(
      await screen.findByRole("region", { name: /Make Qash yours · \d of 6/ }),
    ).toBeInTheDocument();
  });

  it("a forecast shortfall replaces the next-move card", async () => {
    const db = await seedPayAndBudget();
    await db.entries.bulkAdd([
      entry("p1", "2026-10-09", 240000, "ACME PAYROLL", "in"),
      entry("s1", "2026-10-07", 266000, "Shopping"),
    ]);
    await db.balance_anchors.add({
      id: "a1",
      account_id: "acct-cash",
      as_of: "2026-10-05",
      balance_cents: 10000,
      source: "statement",
      created_at: "2026-10-05T00:00:00Z",
    });
    await db.recurring_series.add({
      id: "rent",
      payee: "RENT",
      label: "Rent",
      kind: "bill",
      expected_cents: 165000,
      interval: "monthly",
      next_date: "2026-10-25",
      status: "confirmed",
      source: "manual",
      account_id: null,
      created_at: "2026-10-01T00:00:00Z",
      updated_at: "2026-10-01T00:00:00Z",
    });
    installFakeApi({ session: readySession() });
    renderApp("/");
    const warn = await screen.findByRole("link", {
      name: "Shortfall warning, open the next 30 days",
    });
    expect(warn).toHaveTextContent(
      /(You may be short \$[\d,]+\.\d\d on|Below your cushion from Oct \d+\. Short up to \$[\d,]+\.\d\d by) \w{3} \d+/,
    );
    expect(screen.queryByRole("region", { name: /Payday\. Set aside/ })).toBeNull();
  });
});

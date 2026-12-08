/**
 * In past markets (owner decision, December 7, 2026): the Later plan replayed through every run
 * of real past years since 1928, in today's money. History, never a probability or advice.
 */
import history from "@stackd/rules/market_history";
import { screen, waitFor, within } from "@testing-library/react";
import { openDb, seedDefaults } from "../../src/data/db.ts";
import { growthHistory } from "../../src/engine/bridge.ts";
import { pastWord } from "../../src/features/later/PastMarkets.tsx";
import { LATER_KEY } from "../../src/features/later/useLaterPlan.ts";
import { installFakeApi, readySession } from "../fakeApi.ts";
import { renderApp } from "../render.tsx";

const TABLE = history as unknown as {
  first: number;
  years: Array<{ year: number; real_bps: number }>;
};
const REAL = TABLE.years.map((y) => ({ year: y.year, bps: y.real_bps }));

describe("In past markets", () => {
  beforeEach(async () => {
    const db = openDb("u1");
    await seedDefaults(db);
    installFakeApi({ session: readySession() });
  });

  it("the table is every year from 1928 with no gap", () => {
    expect(TABLE.first).toBe(1928);
    TABLE.years.forEach((y, i) => {
      expect(y.year).toBe(1928 + i);
    });
  });

  it("a 30-year plan has one run per start year, lowest to highest", async () => {
    const p = await growthHistory({
      years: 30,
      start_cents: 1_000_000,
      yearly_add_cents: 600_000,
      target_cents: 50_000_000,
      returns: REAL,
    });
    expect(p.count).toBe(TABLE.years.length - 30 + 1);
    expect(p.windows[0]?.start_year).toBe(1928);
    // one run per start year in order; lowest ≤ middle ≤ highest; every run reached or short
    p.windows.forEach((w, i) => {
      expect(w.start_year).toBe(1928 + i);
    });
    expect(p.worst?.end_cents ?? 0).toBeLessThanOrEqual(p.median_cents ?? 0);
    expect(p.median_cents ?? 0).toBeLessThanOrEqual(p.best?.end_cents ?? 0);
    expect(p.reached_count + p.short_years.length).toBe(p.count);
  });

  it("the word: Held, Short, Mixed, or Past with no goal", () => {
    const base = { windows: [], short_years: [], worst: null, best: null, median_cents: null };
    expect(pastWord({ ...base, count: 3, reached_count: 3 }, true)).toBe("Held");
    expect(pastWord({ ...base, count: 3, reached_count: 0 }, true)).toBe("Short");
    expect(pastWord({ ...base, count: 3, reached_count: 1 }, true)).toBe("Mixed");
    expect(pastWord({ ...base, count: 3, reached_count: 3 }, false)).toBe("Past");
  });

  it("on Later: the runs, the lowest start, in today's money; a plan longer than history says so", async () => {
    const db = openDb("u1");
    await db.settings.put({
      key: LATER_KEY,
      value: {
        age_now: 35,
        retire_age: 65,
        start_cents: 2_000_000,
        monthly_cents: 50_000,
        rates_bps: [300, 500, 700],
        target_cents: 100_000_000,
      },
      updated_at: "x",
    });
    const view = renderApp("/insights/later");
    const card = await screen.findByRole("group", { name: "In past markets" });
    await waitFor(() => expect(card).toHaveTextContent(/Reached your goal in \d+ of 69 runs\./));
    expect(card).toHaveTextContent(/Lowest: a \d{4} start/);
    expect(card).toHaveTextContent("In today's money. History, not a promise.");
    expect(within(card).getByRole("img").getAttribute("aria-label")).toMatch(
      /^Each start year: 1928 /,
    );
    expect(card).not.toHaveTextContent(/%|chance|likely|probab/i);
    view.unmount();
    await db.settings.put({
      key: LATER_KEY,
      value: {
        age_now: 16,
        retire_age: 100,
        start_cents: 0,
        monthly_cents: 1000,
        rates_bps: [300, 500, 700],
        target_cents: 0,
      },
      updated_at: "x",
    });
    renderApp("/insights/later");
    const none = await screen.findByRole("group", { name: "In past markets" });
    await waitFor(() => expect(none).toHaveTextContent(/Set a goal to compare 15 runs\./));
  });
});

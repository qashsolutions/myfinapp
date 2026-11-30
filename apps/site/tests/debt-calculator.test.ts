import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { compare, money, monthName, todayIso } from "../src/calc/debtCalc.ts";

/**
 * The website's debt calculator is the app's engine (owner decision, November 30, 2026): typed as
 * the form would hold them, the golden cases of `bills.payoff_plan` give their expected answers.
 */
const GOLDEN = resolve(
  import.meta.dirname,
  "../../../services/rules/tests/golden/bills.payoff_plan",
);

interface GoldenDebt {
  label: string;
  balance_cents: number;
  apr_bps: number;
  min_payment_cents: number;
}
const golden = (name: string, kind: "input" | "expected") =>
  JSON.parse(readFileSync(resolve(GOLDEN, `${name}.${kind}.json`), "utf8"));
/** Cents or basis points as the visitor types them: 20000 -> "200.00", 2400 -> "24.00". */
const typed = (n: number) => `${Math.trunc(n / 100)}.${String(n % 100).padStart(2, "0")}`;

describe("the debt calculator runs the app's engine", () => {
  it.each([
    ["avalanche_on_the_same_debts_costs_less_interest", "avalanche"],
    ["snowball_pays_the_smallest_balance_first", "snowball"],
  ] as const)("%s", (name, order) => {
    const input = golden(name, "input");
    const expected = golden(name, "expected");
    const rows = (input.debts as GoldenDebt[]).map((d) => ({
      name: d.label,
      balance: typed(d.balance_cents),
      apr: typed(d.apr_bps),
      minimum: typed(d.min_payment_cents),
    }));
    const out = compare(rows, typed(input.extra_cents), input.as_of);
    if (!("result" in out)) throw new Error(out.problem.message);
    const got = out.result[order];
    expect(got.debtFreeMonth).toBe(expected.debt_free_month);
    expect(got.months).toBe(expected.months);
    expect(got.interestCents).toBe(expected.total_interest_cents);
    expect(got.order.map((d) => d.label)).toEqual(
      (expected.order as { label: string }[]).map((d) => d.label),
    );
    // Minimums only costs at least as much as with the extra
    expect(out.result.minimumsOnly.interestCents ?? 0).toBeGreaterThanOrEqual(
      out.result.avalanche.interestCents ?? 0,
    );
  });

  it("says what to fix, first thing first, and never runs on bad input", () => {
    expect(compare([{ name: "", balance: "", apr: "", minimum: "" }], "", "2026-10-10")).toEqual({
      problem: { field: "balance-0", message: "Add a balance first." },
    });
    expect(
      compare([{ name: "", balance: "500", apr: "", minimum: "25" }], "", "2026-10-10"),
    ).toEqual({ problem: { field: "apr-0", message: "Add the rate." } });
    expect(
      compare([{ name: "", balance: "abc", apr: "20", minimum: "25" }], "", "2026-10-10"),
    ).toEqual({ problem: { field: "balance-0", message: "Check the balance." } });
    expect(
      compare([{ name: "", balance: "500", apr: "120", minimum: "25" }], "", "2026-10-10"),
    ).toEqual({ problem: { field: "apr-0", message: "A rate up to 100%." } });
    expect(
      compare([{ name: "", balance: "500", apr: "20", minimum: "25" }], "-5", "2026-10-10"),
    ).toEqual({ problem: { field: "extra", message: "The extra amount can't be below zero." } });
  });

  it("a minimum that never covers the interest says so instead of a date", () => {
    const out = compare(
      [{ name: "Card", balance: "5,000", apr: "29.99", minimum: "50" }],
      "",
      "2026-10-10",
    );
    if (!("result" in out)) throw new Error(out.problem.message);
    expect(out.result.avalanche.stalled).toBe(true);
    expect(out.result.avalanche.debtFreeMonth).toBeNull();
  });

  it("formats with integer maths", () => {
    expect(money(123456789)).toBe("$1,234,567.89");
    expect(money(5)).toBe("$0.05");
    expect(monthName("2027-02")).toBe("February 2027");
    expect(todayIso(new Date(2026, 0, 5))).toBe("2026-01-05");
  });
});

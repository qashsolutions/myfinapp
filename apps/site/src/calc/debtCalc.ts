/**
 * The website's debt payoff calculator (owner decision, November 30, 2026): the app's own engine,
 * `bills.payoff_plan` from @stackd/rules, run on this page. Integer cents and basis points only;
 * amounts and rates are read with the engine's money.parse_amount, as the app's Debt payoff sheet
 * reads them. Nothing here touches the network or storage.
 */
import { RULES, RuleError } from "@stackd/rules";

export interface DebtInput {
  name: string;
  balance: string;
  apr: string;
  minimum: string;
}

export interface PlanSummary {
  stalled: boolean;
  debtFreeMonth: string | null; // "2027-02"
  months: number | null;
  interestCents: number | null;
  order: { label: string; payoffMonth: string | null }[];
}

export interface Comparison {
  avalanche: PlanSummary; // highest rate first
  snowball: PlanSummary; // smallest balance first
  minimumsOnly: PlanSummary; // highest rate first, no extra
  extraCents: number;
}

/** What to fix, the first thing in form order; `field` is the id of the input to focus. */
export interface Problem {
  field: string;
  message: string;
}

export const MAX_DEBTS = 10;

/** One rule from the app's engine registry, by its key. */
function run(key: string, input: Record<string, unknown>): Record<string, unknown> {
  const rule = RULES[key];
  if (!rule) throw new Error(`missing rule ${key}`);
  return rule(input as never) as Record<string, unknown>;
}

function cents(text: string): number {
  return run("money.parse_amount", { text }).cents as number;
}

function summary(out: Record<string, unknown>): PlanSummary {
  const order = (out.order as { label: string; payoff_month: string | null }[] | undefined) ?? [];
  return {
    stalled: out.stalled === true,
    debtFreeMonth: (out.debt_free_month as string | null) ?? null,
    months: (out.months as number | null) ?? null,
    interestCents: (out.total_interest_cents as number | null) ?? null,
    order: order.map((d) => ({ label: d.label, payoffMonth: d.payoff_month })),
  };
}

function plan(
  debts: Record<string, unknown>[],
  extraCents: number,
  asOf: string,
  order: "avalanche" | "snowball",
): PlanSummary {
  return summary(run("bills.payoff_plan", { debts, extra_cents: extraCents, as_of: asOf, order }));
}

type Read = { value: number } | { problem: Problem };

function readCents(raw: string, field: string, what: string): Read {
  const text = raw.trim();
  if (text === "") return { problem: { field, message: `Add the ${what}.` } };
  let value: number;
  try {
    value = cents(text);
  } catch (err) {
    if (err instanceof RuleError) return { problem: { field, message: `Check the ${what}.` } };
    throw err;
  }
  if (value < 0) return { problem: { field, message: `The ${what} can't be below zero.` } };
  return { value };
}

/** Read the form and run both orders, or say what to fix (in form order). */
export function compare(
  rows: DebtInput[],
  extra: string,
  asOf: string,
): { result: Comparison } | { problem: Problem } {
  const filled = rows
    .map((r, i) => ({ ...r, i }))
    .filter((r) => r.balance.trim() !== "" || r.apr.trim() !== "" || r.minimum.trim() !== "");
  if (filled.length === 0)
    return { problem: { field: "balance-0", message: "Add a balance first." } };
  if (filled.length > MAX_DEBTS)
    return { problem: { field: "balance-0", message: `Up to ${MAX_DEBTS} debts.` } };
  const debts: Record<string, unknown>[] = [];
  for (const r of filled) {
    const balance = readCents(r.balance, `balance-${r.i}`, "balance");
    if ("problem" in balance) return balance;
    // "24.99" % -> 2499 basis points, read the way the app reads an APR
    const apr = readCents(r.apr, `apr-${r.i}`, "rate");
    if ("problem" in apr) return apr;
    if (apr.value > 10000)
      return { problem: { field: `apr-${r.i}`, message: "A rate up to 100%." } };
    const minimum = readCents(r.minimum, `minimum-${r.i}`, "minimum");
    if ("problem" in minimum) return minimum;
    debts.push({
      id: `d${r.i}`,
      label: r.name.trim().slice(0, 40) || `Debt ${r.i + 1}`,
      balance_cents: balance.value,
      apr_bps: apr.value,
      min_payment_cents: minimum.value,
    });
  }
  let extraCents = 0;
  if (extra.trim() !== "") {
    const read = readCents(extra, "extra", "extra amount");
    if ("problem" in read) return read;
    extraCents = read.value;
  }
  try {
    return {
      result: {
        avalanche: plan(debts, extraCents, asOf, "avalanche"),
        snowball: plan(debts, extraCents, asOf, "snowball"),
        minimumsOnly: plan(debts, 0, asOf, "avalanche"),
        extraCents,
      },
    };
  } catch (err) {
    if (err instanceof RuleError && err.code === "too_large")
      return { problem: { field: "balance-0", message: "Those numbers are too large." } };
    throw err;
  }
}

const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

/** "2027-02" -> "February 2027". */
export function monthName(ym: string): string {
  const [y, m] = ym.split("-");
  return `${MONTHS[Number(m) - 1] ?? ""} ${y}`;
}

/** Integer cents -> "$1,234.56", with integer maths only. */
export function money(c: number): string {
  const sign = c < 0 ? "-" : "";
  const abs = Math.abs(c);
  const whole = String(Math.trunc(abs / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${sign}$${whole}.${String(abs % 100).padStart(2, "0")}`;
}

/** Today on this device as YYYY-MM-DD (the engine never reads a clock; the page does). */
export function todayIso(now: Date = new Date()): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}`;
}

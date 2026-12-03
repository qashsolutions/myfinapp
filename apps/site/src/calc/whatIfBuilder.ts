/**
 * Build your own (owner, December 2, 2026): the visitor's own money and any changes they drag in,
 * run through the app's whatif.plan on this page. The plan is kept in this browser only
 * (localStorage, `qash.whatif.plan`); it is never sent and never put in a link.
 */
import { RULES, RuleError } from "@stackd/rules";
import { money, monthName } from "./debtCalc.ts";
import { span } from "./whatIf.ts";

export type BlockKind =
  | "spend_less"
  | "raise"
  | "cancel"
  | "debt_extra"
  | "save_more"
  | "lump"
  | "windfall";

/** The blocks to drag in, in the order the palette shows them. */
export const BLOCKS: { kind: BlockKind; label: string; hint: string; value: string }[] = [
  { kind: "spend_less", label: "Spend less", hint: "a month", value: "100" },
  { kind: "cancel", label: "Cancel a subscription", hint: "a month", value: "15" },
  { kind: "raise", label: "A raise", hint: "a month, after tax", value: "200" },
  { kind: "debt_extra", label: "More on debts", hint: "a month", value: "100" },
  { kind: "save_more", label: "Save more", hint: "a month", value: "50" },
  { kind: "lump", label: "Savings on debt", hint: "once, from savings", value: "1,000" },
  {
    kind: "windfall",
    label: "A windfall on debt",
    hint: "once, a bonus or refund",
    value: "1,000",
  },
];

export const MAX_BLOCKS = 12;
export const MAX_DEBT_ROWS = 3;
export const STORE_KEY = "qash.whatif.plan";

export interface DebtRow {
  balance: string;
  apr: string;
  minimum: string;
}

export interface Block {
  kind: BlockKind;
  amount: string;
}

export interface PlanState {
  debts: DebtRow[];
  savings: string;
  save: string;
  rate: string;
  years: string;
  freedTo: "debts" | "savings";
  blocks: Block[];
}

export const START: PlanState = {
  debts: [
    { balance: "4,200", apr: "24.99", minimum: "120" },
    { balance: "9,800", apr: "7.5", minimum: "260" },
  ],
  savings: "2,500",
  save: "150",
  rate: "4",
  years: "5",
  freedTo: "debts",
  blocks: [
    { kind: "spend_less", amount: "100" },
    { kind: "debt_extra", amount: "75" },
  ],
};

export interface Problem {
  field: string;
  message: string;
}

export interface Line {
  month: number;
  debt: number | null;
  savings: number;
}

export interface PlanResult {
  word: string;
  tone: "good" | "bad" | "plain";
  line: string;
  details: string[];
  before: Line[];
  after: Line[];
}

function rule(key: string, input: Record<string, unknown>): Record<string, unknown> {
  const fn = RULES[key];
  if (!fn) throw new Error(`missing rule ${key}`);
  return fn(input as never) as Record<string, unknown>;
}

class Stop extends Error {
  constructor(readonly problem: Problem) {
    super(problem.message);
  }
}

function cents(raw: string, field: string, what: string, optional = true): number {
  const text = raw.trim();
  if (text === "") {
    if (optional) return 0;
    throw new Stop({ field, message: `Add the ${what}.` });
  }
  let value: number;
  try {
    value = rule("money.parse_amount", { text }).cents as number;
  } catch (err) {
    if (err instanceof RuleError) throw new Stop({ field, message: `Check the ${what}.` });
    throw err;
  }
  if (value < 0) throw new Stop({ field, message: `The ${what} can't be below zero.` });
  return value;
}

/** A stored plan read back, or null when it isn't one (never trusted as it is). */
export function parseStored(raw: string | null): PlanState | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as Partial<PlanState>;
    const str = (x: unknown) => (typeof x === "string" ? x.slice(0, 20) : "");
    const kinds = new Set(BLOCKS.map((b) => b.kind));
    if (!Array.isArray(v.debts) || !Array.isArray(v.blocks)) return null;
    return {
      debts: v.debts.slice(0, MAX_DEBT_ROWS).map((d) => ({
        balance: str(d?.balance),
        apr: str(d?.apr),
        minimum: str(d?.minimum),
      })),
      savings: str(v.savings),
      save: str(v.save),
      rate: str(v.rate),
      years: str(v.years),
      freedTo: v.freedTo === "savings" ? "savings" : "debts",
      blocks: v.blocks
        .filter((b) => b && kinds.has(b.kind as BlockKind))
        .slice(0, MAX_BLOCKS)
        .map((b) => ({ kind: b.kind as BlockKind, amount: str(b.amount) })),
    };
  } catch {
    return null;
  }
}

/** Read the plan and run it, or say what to fix first (in the page's order). */
export function runPlan(
  state: PlanState,
  asOf: string,
): { result: PlanResult } | { problem: Problem } {
  try {
    const debts = state.debts
      .map((d, i) => ({ ...d, i }))
      .filter((d) => d.balance.trim() !== "" || d.apr.trim() !== "" || d.minimum.trim() !== "")
      .map((d) => {
        const apr = cents(d.apr, `plan-apr-${d.i}`, "rate", false);
        if (apr > 10000)
          throw new Stop({ field: `plan-apr-${d.i}`, message: "A rate up to 100%." });
        return {
          id: `d${d.i}`,
          label: `Debt ${d.i + 1}`,
          balance_cents: cents(d.balance, `plan-balance-${d.i}`, "balance", false),
          apr_bps: apr,
          min_payment_cents: cents(d.minimum, `plan-minimum-${d.i}`, "minimum", false),
        };
      });
    const savings = cents(state.savings, "plan-savings", "savings");
    const save = cents(state.save, "plan-save", "amount you save");
    const rate = cents(state.rate, "plan-rate", "growth rate");
    if (rate > 10000) throw new Stop({ field: "plan-rate", message: "A rate up to 100%." });
    const years = state.years.trim() === "" ? 5 : Number(state.years.trim());
    if (!Number.isInteger(years) || years < 1 || years > 40)
      throw new Stop({ field: "plan-years", message: "From 1 to 40 years." });
    const changes = state.blocks.map((b, i) => {
      const amount = cents(b.amount, `block-${i}`, "amount", false);
      if (b.kind === "windfall") return { kind: "lump", amount_cents: amount, from_savings: false };
      if (b.kind === "lump") return { kind: "lump", amount_cents: amount, from_savings: true };
      return { kind: b.kind, amount_cents: amount };
    });
    let out: Record<string, unknown>;
    try {
      out = rule("whatif.plan", {
        debts,
        extra_cents: 0,
        savings_cents: savings,
        save_cents: save,
        return_bps: rate,
        months: years * 12,
        changes,
        as_of: asOf,
        freed_to: state.freedTo,
      });
    } catch (err) {
      if (err instanceof RuleError && err.code === "not_enough_savings") {
        const at = state.blocks.findIndex((b) => b.kind === "lump");
        throw new Stop({
          field: `block-${Math.max(0, at)}`,
          message: "That's more than your savings.",
        });
      }
      if (err instanceof RuleError && err.code === "too_large")
        throw new Stop({ field: "plan-savings", message: "Those numbers are too large." });
      throw err;
    }
    return { result: describe(out, years) };
  } catch (err) {
    if (err instanceof Stop) return { problem: err.problem };
    throw err;
  }
}

type Side = {
  stalled: boolean;
  debt_free_month: string | null;
  savings_cents: number;
  points: { month: number; debt_cents: number | null; savings_cents: number }[];
};

function lines(side: Side): Line[] {
  return side.points.map((p) => ({ month: p.month, debt: p.debt_cents, savings: p.savings_cents }));
}

function describe(out: Record<string, unknown>, years: number): PlanResult {
  const before = out.before as Side;
  const after = out.after as Side;
  const more = out.savings_more_cents as number;
  const sooner = out.months_sooner as number | null;
  const saved = out.interest_saved_cents as number | null;
  const status = out.status as string;
  const inYears = `in ${years} year${years === 1 ? "" : "s"}`;
  const savingsLine =
    more > 0
      ? `${money(more)} more saved ${inYears}.`
      : more < 0
        ? `${money(-more)} less saved ${inYears}.`
        : "";
  const base = { before: lines(before), after: lines(after) };
  if (status === "no_debt")
    return {
      word: more > 0 ? "More" : "Same",
      tone: more > 0 ? "good" : "plain",
      line: `${money(after.savings_cents)} saved ${inYears}`,
      details: [savingsLine].filter(Boolean),
      ...base,
    };
  if (status === "stalled")
    return {
      word: "Stuck",
      tone: "bad",
      line: "A payment doesn't cover its interest.",
      details: ["Add more on debts to see a date."],
      ...base,
    };
  const date = after.debt_free_month ? `Debt-free by ${monthName(after.debt_free_month)}.` : "";
  if (status === "same")
    return {
      word: "Same",
      tone: "plain",
      line: "Same debt-free date.",
      details: [date, savingsLine].filter(Boolean),
      ...base,
    };
  return {
    word: "Sooner",
    tone: "good",
    line:
      sooner !== null && saved !== null
        ? `Debt-free ${span(sooner)} sooner · ${money(saved)} less interest`
        : "Debt-free. Your plan today never gets there.",
    details: [date, savingsLine].filter(Boolean),
    ...base,
  };
}

/**
 * The website's What if page (owner, December 2, 2026): nine ready-made scenarios, each the app's
 * own rule from @stackd/rules run on this page. Integer cents and basis points only; amounts and
 * rates are read with the engine's money.parse_amount, as the debt calculator reads them. Nothing
 * here touches the network; Build your own (whatIfBuilder.ts) keeps its blocks in this browser.
 */
import { RULES, RuleError } from "@stackd/rules";
import { compare, money, monthName } from "./debtCalc.ts";

export type FieldKind = "money" | "percent" | "whole" | "choice";

export interface Field {
  id: string;
  label: string;
  kind: FieldKind;
  value?: string; // what the box starts with
  optional?: boolean;
  options?: { value: string; label: string }[];
  /** Suggested values shown as chips beside the box (signed-off ones only); any own value too. */
  chips?: string[];
  /** One short line under the box. */
  help?: string;
  /** Starts a new group of boxes with this heading ("What you own"). */
  section?: string;
}

export interface Bar {
  label: string;
  value: number; // in the bar's own unit (months or cents)
  text: string;
  tone: "now" | "new";
}

export interface Series {
  label: string;
  tone: "a" | "b" | "c" | "debt";
  values: (number | null)[]; // cents, one per x label
  /** Drawn dashed: things as they are, beside the plan. */
  dashed?: boolean;
}

export interface Chart {
  x: string[]; // a label per point ("Today", "2030", "Age 67")
  series: Series[];
}

export interface Result {
  word: string;
  tone: "good" | "bad" | "plain";
  /** The big number or date the answer leads with. */
  headline?: string;
  line: string;
  details: string[];
  bars: Bar[];
  chart?: Chart;
  /** A year-by-year table: column names, then rows of text. */
  table?: { head: string[]; rows: string[][] };
}

export interface Problem {
  field: string;
  message: string;
}

export type Answer = { result: Result } | { problem: Problem };

export type Group = "grow" | "debt" | "save";

export interface Scenario {
  key: string;
  group: Group;
  /** The plain question it answers: the menu label and the heading. */
  question: string;
  /** When it helps, in one line. */
  why: string;
  fields: Field[];
  run: (v: Record<string, string>, asOf: string) => Answer;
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

/** One box read as cents (or basis points for a percent), or a plain message naming it. */
function read(v: Record<string, string>, f: Field): number {
  const text = (v[f.id] ?? "").trim();
  const what = f.label.replace(/,.*$/, "").toLowerCase();
  if (text === "") {
    if (f.optional) return 0;
    throw new Stop({ field: f.id, message: `Add the ${what}.` });
  }
  if (f.kind === "whole") {
    if (!/^[0-9]{1,3}$/.test(text)) throw new Stop({ field: f.id, message: `Check the ${what}.` });
    return Number(text);
  }
  let cents: number;
  try {
    cents = rule("money.parse_amount", { text }).cents as number;
  } catch (err) {
    if (err instanceof RuleError) throw new Stop({ field: f.id, message: `Check the ${what}.` });
    throw err;
  }
  if (cents < 0) throw new Stop({ field: f.id, message: `The ${what} can't be below zero.` });
  if (f.kind === "percent" && cents > 10000)
    throw new Stop({ field: f.id, message: "A rate up to 100%." });
  return cents;
}

/** Every box read, then each one by its id (a missing id reads as 0). */
function values(fields: Field[], v: Record<string, string>): (id: string) => number {
  const out = new Map<string, number>();
  for (const f of fields) if (f.kind !== "choice") out.set(f.id, read(v, f));
  return (id) => out.get(id) ?? 0;
}

/** 14 -> "1 year 2 months". */
export function span(months: number): string {
  const y = Math.trunc(months / 12);
  const m = months % 12;
  const part = (n: number, w: string) => (n === 0 ? "" : `${n} ${w}${n === 1 ? "" : "s"}`);
  return [part(y, "year"), part(m, "month")].filter(Boolean).join(" ") || "0 months";
}

/** "2026-12-02" + n years -> "2031-12-01". */
function yearsOn(asOf: string, years: number): string {
  return `${Number(asOf.slice(0, 4)) + years}${asOf.slice(4, 7)}-01`;
}

function guard(run: (v: Record<string, string>, asOf: string) => Result) {
  return (v: Record<string, string>, asOf: string): Answer => {
    try {
      return { result: run(v, asOf) };
    } catch (err) {
      if (err instanceof Stop) return { problem: err.problem };
      if (err instanceof RuleError) {
        const field = Object.keys(v)[0] ?? "";
        if (err.code === "too_large")
          return { problem: { field, message: "Those numbers are too large." } };
        if (err.code === "too_far") return { problem: { field, message: "That's too far ahead." } };
        return { problem: { field, message: "Check your numbers." } };
      }
      throw err;
    }
  };
}

type Side = {
  months: number | null;
  debt_free_month: string | null;
  interest_cents: number | null;
};

function debtBars(before: Side, after: Side, newLabel: string): Bar[] {
  const bar = (s: Side, label: string, tone: Bar["tone"]): Bar => ({
    label,
    value: s.months ?? 600,
    text:
      s.months === null
        ? "No date"
        : `${span(s.months)} · ${money(s.interest_cents ?? 0)} interest`,
    tone,
  });
  return [bar(before, "Now", "now"), bar(after, newLabel, "new")];
}

function debtResult(out: Record<string, unknown>, newLabel: string): Result {
  const before = out.before as Side;
  const after = out.after as Side;
  const status = out.status as string;
  const bars = debtBars(before, after, newLabel);
  if (status === "stalled")
    return {
      word: "Stuck",
      tone: "bad",
      line: "The payment doesn't cover the interest.",
      details: ["Pay more each month to see a date."],
      bars,
    };
  if (status === "same")
    return {
      word: "Same",
      tone: "plain",
      line: "No change to your debt-free date.",
      details: [],
      bars,
    };
  const when = after.debt_free_month ? `Debt-free by ${monthName(after.debt_free_month)}.` : "";
  const instead = before.debt_free_month
    ? `Instead of ${monthName(before.debt_free_month)}.`
    : "Instead of never at today's payment.";
  const sooner = out.months_sooner as number | null;
  const saved = out.interest_saved_cents as number | null;
  return {
    word: "Sooner",
    tone: "good",
    headline: after.debt_free_month ? monthName(after.debt_free_month) : undefined,
    line:
      sooner !== null && saved !== null
        ? `${span(sooner)} sooner · ${money(saved)} less interest`
        : "You get there. Today's payment never does.",
    details: [when, instead].filter(Boolean),
    bars,
  };
}

/** The signed-off planning rates (Later's 3 / 5 / 7%, October 25, 2026), and none. */
const RATE_CHIPS = ["0", "3", "5", "7"];
const RATE_HELP = "3, 5 and 7% are the planning rates the Qash app uses.";

const ONE_DEBT: Field[] = [
  { id: "balance", label: "Balance, $", kind: "money", value: "6,000" },
  { id: "apr", label: "Rate (APR), %", kind: "percent", value: "22.99" },
  { id: "payment", label: "Payment a month, $", kind: "money", value: "180" },
];

function oneDebt(n: (id: string) => number) {
  return [
    {
      id: "d",
      label: "Debt",
      balance_cents: n("balance"),
      apr_bps: n("apr"),
      min_payment_cents: n("payment"),
    },
  ];
}

const loan: Scenario = {
  key: "loan",
  group: "debt",
  question: "Should I pay one debt faster?",
  why: "See the months and interest a little more each month saves.",
  fields: [...ONE_DEBT, { id: "more", label: "More a month, $", kind: "money", value: "100" }],
  run: guard((v, asOf) => {
    const n = values(loan.fields, v);
    const out = rule("whatif.debt", {
      debts: oneDebt(n),
      extra_cents: 0,
      add_cents: n("more"),
      as_of: asOf,
    });
    return debtResult(out, `With ${money(n("more"))} more`);
  }),
};

const savings: Scenario = {
  key: "savings",
  group: "debt",
  question: "Should I use savings on a debt?",
  why: "One payment from savings today, and what it saves you.",
  fields: [...ONE_DEBT, { id: "lump", label: "From savings, $", kind: "money", value: "2,000" }],
  run: guard((v, asOf) => {
    const n = values(savings.fields, v);
    const out = rule("whatif.lump_sum", {
      debts: oneDebt(n),
      extra_cents: 0,
      lump_cents: n("lump"),
      as_of: asOf,
    });
    const r = debtResult(out, `With ${money(n("lump"))} today`);
    const unused = out.unused_cents as number;
    if (unused > 0) r.details.push(`${money(unused)} more than you owe stays saved.`);
    r.details.push("Keep some savings for surprises.");
    return r;
  }),
};

const transfer: Scenario = {
  key: "transfer",
  group: "debt",
  question: "Is a balance transfer worth it?",
  why: "A lower rate, the fee and the intro months, all counted.",
  fields: [
    ...ONE_DEBT,
    { id: "offer_apr", label: "New rate after intro, %", kind: "percent", value: "17.99" },
    { id: "promo_apr", label: "Intro rate, %", kind: "percent", value: "0" },
    { id: "promo_months", label: "Intro months", kind: "whole", value: "15" },
    { id: "fee", label: "Transfer fee, %", kind: "percent", value: "3" },
  ],
  run: guard((v, asOf) => {
    const n = values(transfer.fields, v);
    const out = rule("bills.consolidation", {
      debts: oneDebt(n),
      offer: {
        apr_bps: n("offer_apr"),
        fee_bps: n("fee"),
        promo_months: n("promo_months"),
        promo_apr_bps: n("promo_apr"),
      },
      payment_cents: n("payment"),
      as_of: asOf,
    });
    const today = out.today as { months: number | null; interest_cents: number | null };
    const moved = out.consolidated as {
      months: number | null;
      interest_cents: number | null;
      fee_cents: number;
      cost_cents: number | null;
    };
    const saves = out.saves_cents as number | null;
    const bars: Bar[] = [
      {
        label: "Stay put",
        value: today.months ?? 600,
        text:
          today.months === null
            ? "No date"
            : `${span(today.months)} · ${money(today.interest_cents ?? 0)} interest`,
        tone: "now",
      },
      {
        label: "Move it",
        value: moved.months ?? 600,
        text:
          moved.months === null
            ? "No date"
            : `${span(moved.months)} · ${money(moved.cost_cents ?? 0)} interest and fee`,
        tone: "new",
      },
    ];
    if (saves === null)
      return {
        word: "Stuck",
        tone: "bad",
        line: "The payment doesn't cover the interest.",
        details: ["Pay more each month to see a date."],
        bars,
      };
    if (saves > 0)
      return {
        word: "Saves",
        tone: "good",
        line: `${money(saves)} less, fee included`,
        details: [`The fee is ${money(moved.fee_cents)}.`],
        bars,
      };
    return {
      word: "Costs more",
      tone: "bad",
      line: `${money(-saves)} more, fee included`,
      details: ["Staying put costs less."],
      bars,
    };
  }),
};

const save: Scenario = {
  key: "save",
  group: "save",
  question: "When can I afford it?",
  why: "A trip, a car, a deposit. See the date, and how to bring it closer.",
  fields: [
    { id: "target", label: "Goal, $", kind: "money", value: "5,000" },
    { id: "saved", label: "Saved so far, $", kind: "money", value: "800", optional: true },
    { id: "now", label: "Saving a month now, $", kind: "money", value: "200", optional: true },
    { id: "more", label: "More a month, $", kind: "money", value: "100" },
  ],
  run: guard((v, asOf) => {
    const n = values(save.fields, v);
    const remaining = Math.max(0, n("target") - n("saved"));
    const out = rule("whatif.goal", {
      remaining_cents: remaining,
      per_month_cents: n("now"),
      add_cents: n("more"),
      as_of: asOf,
    });
    const now = out.months_now as number | null;
    const next = out.months_new as number | null;
    const bars: Bar[] = [
      { label: "Now", value: now ?? 1200, text: now === null ? "No date" : span(now), tone: "now" },
      {
        label: `With ${money(n("more"))} more`,
        value: next ?? 1200,
        text: next === null ? "No date" : span(next),
        tone: "new",
      },
    ];
    if (remaining === 0)
      return { word: "Done", tone: "good", line: "You already have it.", details: [], bars: [] };
    if (out.status === "never")
      return {
        word: "No date",
        tone: "bad",
        line: "Add an amount a month to see a date.",
        details: [],
        bars,
      };
    const finish = out.finish_new as string;
    if (out.status === "same")
      return {
        word: "Same",
        tone: "plain",
        line: `Done by ${monthName(finish)}.`,
        details: [],
        bars,
      };
    const sooner = out.months_sooner as number | null;
    return {
      word: "Sooner",
      tone: "good",
      line: sooner === null ? `Done by ${monthName(finish)}.` : `${span(sooner)} sooner`,
      details: [
        `Done by ${monthName(finish)}.`,
        out.finish_now ? `Instead of ${monthName(out.finish_now as string)}.` : "Instead of never.",
      ],
      bars,
    };
  }),
};

const grows: Scenario = {
  key: "grows",
  group: "save",
  question: "How much for a goal whose price goes up?",
  why: "College or a home costs more each year. See what to put aside.",
  fields: [
    { id: "cost", label: "What it costs today, $", kind: "money", value: "40,000" },
    { id: "years", label: "Years from now", kind: "whole", value: "10" },
    { id: "rise", label: "Price rise a year, %", kind: "percent", value: "4" },
    { id: "saved", label: "Saved so far, $", kind: "money", value: "2,000", optional: true },
    { id: "ret", label: "Savings grow a year, %", kind: "percent", value: "5", chips: RATE_CHIPS },
  ],
  run: guard((v, asOf) => {
    const n = values(grows.fields, v);
    if (n("years") < 1) throw new Stop({ field: "years", message: "At least 1 year." });
    const out = rule("growth.goal_plan", {
      today_cost_cents: n("cost"),
      cost_rise_bps: n("rise"),
      return_bps: n("ret"),
      saved_cents: n("saved"),
      as_of: asOf,
      target_date: yearsOn(asOf, n("years")),
    });
    const future = out.future_cost_cents as number;
    const monthly = out.monthly_needed_cents as number;
    if (out.already_enough === true)
      return {
        word: "Covered",
        tone: "good",
        line: "What you have should grow enough.",
        details: [`It may cost ${money(future)} then.`],
        bars: [],
      };
    return {
      word: "Plan",
      tone: "plain",
      line: `${money(monthly)} a month`,
      details: [
        `It may cost ${money(future)} by then.`,
        `Your ${money(n("saved"))} may grow to ${money(out.saved_grows_to_cents as number)}.`,
      ],
      bars: [
        { label: "Today's price", value: n("cost"), text: money(n("cost")), tone: "now" },
        { label: "Price then", value: future, text: money(future), tone: "new" },
      ],
    };
  }),
};

const subs: Scenario = {
  key: "subs",
  group: "save",
  question: "What do my subscriptions really cost?",
  why: "Small monthly charges, added up for a year and five.",
  fields: [
    { id: "s1", label: "Subscription 1 a month, $", kind: "money", value: "17.99" },
    { id: "s2", label: "Subscription 2 a month, $", kind: "money", value: "10.99", optional: true },
    { id: "s3", label: "Subscription 3 a month, $", kind: "money", value: "", optional: true },
    { id: "s4", label: "Subscription 4 a month, $", kind: "money", value: "", optional: true },
    {
      id: "ret",
      label: "Saved instead grows a year, %",
      kind: "percent",
      value: "5",
      chips: RATE_CHIPS,
    },
  ],
  run: guard((v, asOf) => {
    const n = values(subs.fields, v);
    const series = ["s1", "s2", "s3", "s4"]
      .filter((k) => n(k) > 0)
      .map((k) => ({ id: k, label: k, interval: "monthly", expected_cents: n(k) }));
    if (series.length === 0) throw new Stop({ field: "s1", message: "Add a subscription." });
    const cost = rule("recurring.yearly_cost", { series });
    const monthly = cost.monthly_cents as number;
    const grown = rule("whatif.plan", {
      debts: [],
      extra_cents: 0,
      savings_cents: 0,
      save_cents: 0,
      return_bps: n("ret"),
      months: 60,
      changes: [{ kind: "cancel", amount_cents: monthly }],
      as_of: asOf,
    });
    const five = (grown.after as { savings_cents: number }).savings_cents;
    return {
      word: "Back",
      tone: "good",
      line: `${money(cost.yearly_cents as number)} a year`,
      details: [`Saved instead, about ${money(five)} in 5 years.`],
      bars: [
        {
          label: "A year",
          value: cost.yearly_cents as number,
          text: money(cost.yearly_cents as number),
          tone: "now",
        },
        { label: "5 years, saved", value: five, text: money(five), tone: "new" },
      ],
    };
  }),
};

const emergency: Scenario = {
  key: "emergency",
  group: "save",
  question: "How long would my savings last?",
  why: "Months of must-pay costs covered, and when you reach your goal.",
  fields: [
    { id: "essentials", label: "Must-pay costs a month, $", kind: "money", value: "3,000" },
    {
      id: "saved",
      label: "Saved for emergencies, $",
      kind: "money",
      value: "1,500",
      optional: true,
    },
    { id: "plan", label: "Adding a month, $", kind: "money", value: "250", optional: true },
    {
      id: "target",
      label: "Goal",
      kind: "choice",
      value: "3",
      options: [
        { value: "3", label: "3 months" },
        { value: "6", label: "6 months" },
      ],
    },
  ],
  run: guard((v) => {
    const n = values(emergency.fields, v);
    if (n("essentials") === 0)
      throw new Stop({ field: "essentials", message: "Add your must-pay costs." });
    const months = v.target === "6" ? 6 : 3;
    const out = rule("emergency.summary", {
      saved_cents: n("saved"),
      essentials_cents: n("essentials"),
      target_months: months,
      monthly_plan_cents: n("plan"),
    });
    const tenths = out.runway_tenths as number;
    const runway = `${Math.trunc(tenths / 10)}.${tenths % 10}`;
    const goal = (
      out.milestones as {
        key: string;
        target_cents: number;
        reached: boolean;
        eta_months: number | null;
      }[]
    ).find((m) => m.key === "target");
    const reached = goal?.reached === true;
    const eta = goal?.eta_months ?? null;
    return {
      word: reached ? "Covered" : `${runway} months`,
      tone: reached ? "good" : "plain",
      line: reached ? `${months} months of costs saved.` : `Your savings cover ${runway} months.`,
      details: reached
        ? []
        : [
            eta === null
              ? "Add a monthly amount to see a date."
              : `${months} months covered in ${span(eta)}.`,
          ],
      bars: [
        { label: "Saved", value: n("saved"), text: money(n("saved")), tone: "now" },
        {
          label: `${months}-month goal`,
          value: goal?.target_cents ?? 0,
          text: money(goal?.target_cents ?? 0),
          tone: "new",
        },
      ],
    };
  }),
};

const retire: Scenario = {
  key: "retire",
  group: "grow",
  question: "Will I have enough at retirement?",
  why: "Your savings by the age you stop working, at three rates.",
  fields: [
    { id: "age", label: "Your age", kind: "whole", value: "35" },
    { id: "stop", label: "Stop working at", kind: "whole", value: "67" },
    { id: "saved", label: "Saved so far, $", kind: "money", value: "20,000", optional: true },
    { id: "monthly", label: "Adding a month, $", kind: "money", value: "400", optional: true },
    { id: "goal", label: "Goal, $", kind: "money", value: "", optional: true },
  ],
  run: guard((v) => {
    const n = values(retire.fields, v);
    if (n("age") < 16 || n("age") > 99)
      throw new Stop({ field: "age", message: "An age from 16 to 99." });
    if (n("stop") <= n("age") || n("stop") > 100)
      throw new Stop({ field: "stop", message: "An age after yours, up to 100." });
    const out = rule("growth.projection", {
      age_now: n("age"),
      retire_age: n("stop"),
      start_cents: n("saved"),
      monthly_cents: n("monthly"),
      rates_bps: [300, 500, 700],
      target_cents: n("goal"),
    });
    const [low, mid, high] = out.at_retirement_cents as number[];
    const details = [`Between ${money(low ?? 0)} and ${money(high ?? 0)}.`];
    let word = "Growing";
    let tone: Result["tone"] = "plain";
    if (out.reaches_target === true) {
      word = "Ahead";
      tone = "good";
    } else if (out.reaches_target === false) {
      word = "Behind";
      tone = "bad";
      details.push(`${money(out.monthly_needed_cents as number)} a month reaches your goal.`);
    }
    const points = out.points as { age: number; balances_cents: number[] }[];
    return {
      word,
      tone,
      headline: dollars(mid ?? 0),
      line: `About this at ${n("stop")}, at 5% a year`,
      details,
      bars: [],
      chart: {
        x: points.map((p) => `Age ${p.age}`),
        series: [
          { label: "At 7%", tone: "c", values: points.map((p) => p.balances_cents[2] ?? 0) },
          { label: "At 5%", tone: "a", values: points.map((p) => p.balances_cents[1] ?? 0) },
          { label: "At 3%", tone: "b", values: points.map((p) => p.balances_cents[0] ?? 0) },
        ],
      },
    };
  }),
};

/** Whole dollars for a big headline ("$63,055"); the details keep the cents. */
export function dollars(cents: number): string {
  const sign = cents < 0 ? "-" : "";
  const d = Math.round(Math.abs(cents) / 100);
  return `${sign}$${String(d).replace(/\B(?=(\d{3})+(?!\d))/g, ",")}`;
}

/** "$1.2M", "$48k", "$950": for chart labels only. */
export function shortMoney(cents: number): string {
  const sign = cents < 0 ? "-" : "";
  const d = Math.abs(Math.trunc(cents / 100));
  if (d >= 1_000_000) return `${sign}$${(Math.round(d / 100_000) / 10).toString()}M`;
  if (d >= 10_000) return `${sign}$${Math.round(d / 1000)}k`;
  if (d >= 1000) return `${sign}$${(Math.round(d / 100) / 10).toString()}k`;
  return `${sign}$${d}`;
}

type ProjPoint = {
  year: number;
  month: string;
  assets_cents: number;
  debt_cents: number | null;
  net_cents: number | null;
};

const grow: Scenario = {
  key: "money",
  group: "grow",
  question: "How much will I have in X years?",
  why: "What you save today and each month, grown over the years you pick.",
  fields: [
    { id: "saved", label: "Saved today, $", kind: "money", value: "10,000", optional: true },
    { id: "monthly", label: "Adding each month, $", kind: "money", value: "300", optional: true },
    {
      id: "rate",
      label: "Growth a year, %",
      kind: "percent",
      optional: true,
      value: "5",
      chips: RATE_CHIPS,
      help: RATE_HELP,
    },
    {
      id: "years",
      label: "Years from today",
      kind: "whole",
      value: "10",
      chips: ["5", "10", "20", "30"],
    },
  ],
  run: guard((v, asOf) => {
    const n = values(grow.fields, v);
    const years = n("years");
    if (years < 1 || years > 100)
      throw new Stop({ field: "years", message: "From 1 to 100 years." });
    if (n("saved") === 0 && n("monthly") === 0)
      throw new Stop({ field: "saved", message: "Add what you have or add each month." });
    const out = rule("networth.projection", {
      assets: [
        {
          id: "s",
          label: "Savings",
          value_cents: n("saved"),
          growth_bps: n("rate"),
          monthly_cents: n("monthly"),
        },
      ],
      debts: [],
      extra_cents: 0,
      years,
      as_of: asOf,
    });
    const points = out.points as ProjPoint[];
    const last = points[points.length - 1] as ProjPoint;
    const putIn = n("saved") + n("monthly") * 12 * years;
    return {
      word: "Up",
      tone: "good",
      headline: dollars(last.assets_cents),
      line: `in ${years} ${years === 1 ? "year" : "years"}, by ${last.month.slice(0, 4)}`,
      details: [`You put in ${money(putIn)}.`, `Growth adds ${money(last.assets_cents - putIn)}.`],
      bars: [],
      chart: {
        x: points.map((p) => (p.year === 0 ? "Today" : p.month.slice(0, 4))),
        series: [
          { label: "Your money", tone: "a", values: points.map((p) => p.assets_cents) },
          {
            label: "What you put in",
            tone: "b",
            values: points.map((p) => n("saved") + n("monthly") * 12 * p.year),
          },
        ],
      },
    };
  }),
};

const NO_RATE = "Leave it empty for no change in value.";

const worth: Scenario = {
  key: "networth",
  group: "grow",
  question: "What will my net worth be, year by year?",
  why: "What you own minus what you owe, each year and at retirement.",
  fields: [
    {
      id: "cash",
      label: "Cash and savings, $",
      kind: "money",
      value: "8,000",
      optional: true,
      section: "What you own",
      help: "Counted at 0%: cash doesn't grow on its own.",
    },
    { id: "inv", label: "Investments, $", kind: "money", value: "15,000", optional: true },
    {
      id: "inv_add",
      label: "Adding to investments a month, $",
      kind: "money",
      value: "200",
      optional: true,
    },
    {
      id: "inv_rate",
      label: "Investments grow a year, %",
      kind: "percent",
      optional: true,
      value: "5",
      chips: RATE_CHIPS,
      help: RATE_HELP,
    },
    { id: "ret", label: "Retirement accounts, $", kind: "money", value: "40,000", optional: true },
    {
      id: "ret_add",
      label: "Adding to retirement a month, $",
      kind: "money",
      value: "500",
      optional: true,
    },
    {
      id: "ret_rate",
      label: "Retirement grows a year, %",
      kind: "percent",
      optional: true,
      value: "5",
      chips: RATE_CHIPS,
    },
    { id: "home", label: "Home value, $", kind: "money", value: "", optional: true },
    {
      id: "home_rate",
      label: "Home value change a year, %",
      kind: "percent",
      value: "",
      optional: true,
      help: NO_RATE,
    },
    { id: "car", label: "Car value, $", kind: "money", value: "", optional: true },
    {
      id: "car_rate",
      label: "Car value change a year, %",
      kind: "percent",
      value: "",
      optional: true,
      help: NO_RATE,
    },
    {
      id: "mort",
      label: "Mortgage owed, $",
      kind: "money",
      value: "",
      optional: true,
      section: "What you owe",
    },
    { id: "mort_apr", label: "Mortgage rate, %", kind: "percent", value: "", optional: true },
    {
      id: "mort_pay",
      label: "Mortgage payment a month, $",
      kind: "money",
      value: "",
      optional: true,
    },
    { id: "debt", label: "Other debts owed, $", kind: "money", value: "6,000", optional: true },
    { id: "debt_apr", label: "Their rate, %", kind: "percent", value: "18", optional: true },
    {
      id: "debt_pay",
      label: "Paying on them a month, $",
      kind: "money",
      value: "250",
      optional: true,
    },
    {
      id: "years",
      label: "Years from today",
      kind: "whole",
      value: "30",
      chips: ["5", "10", "20", "30"],
      section: "How far ahead",
    },
    {
      id: "age",
      label: "Your age (optional)",
      kind: "whole",
      value: "",
      optional: true,
      help: "With your age, the years show as ages.",
    },
  ],
  run: guard((v, asOf) => {
    const n = values(worth.fields, v);
    const years = n("years");
    if (years < 1 || years > 100)
      throw new Stop({ field: "years", message: "From 1 to 100 years." });
    const age = n("age");
    if (age !== 0 && (age < 16 || age > 99))
      throw new Stop({ field: "age", message: "An age from 16 to 99." });
    const kinds: [string, string, string | null, string | null][] = [
      ["cash", "Cash", null, null],
      ["inv", "Investments", "inv_rate", "inv_add"],
      ["ret", "Retirement", "ret_rate", "ret_add"],
      ["home", "Home", "home_rate", null],
      ["car", "Car", "car_rate", null],
    ];
    const owned = kinds
      .map(([id, label, rate, add]) => ({
        id,
        label,
        value_cents: n(id),
        growth_bps: rate ? n(rate) : 0,
        monthly_cents: add ? n(add) : 0,
      }))
      .filter((a) => a.value_cents > 0 || a.monthly_cents > 0);
    const owing: [string, string, string, string, string][] = [
      ["m", "Mortgage", "mort", "mort_apr", "mort_pay"],
      ["d", "Other debts", "debt", "debt_apr", "debt_pay"],
    ];
    const debts = owing
      .filter(([, , b]) => n(b) > 0)
      .map(([id, label, b, apr, pay]) => ({
        id,
        label,
        balance_cents: n(b),
        apr_bps: n(apr),
        min_payment_cents: n(pay),
      }));
    if (owned.length === 0 && debts.length === 0)
      throw new Stop({ field: "cash", message: "Add something you own or owe." });
    const out = rule("networth.projection", {
      assets: owned,
      debts,
      extra_cents: 0,
      years,
      as_of: asOf,
    });
    const points = out.points as ProjPoint[];
    const first = points[0] as ProjPoint;
    const last = points[points.length - 1] as ProjPoint;
    const when = (p: ProjPoint) =>
      p.year === 0 ? "Today" : age ? `Age ${age + p.year}` : p.month.slice(0, 4);
    if (out.stalled === true || last.net_cents === null)
      return {
        word: "Stalled",
        tone: "bad",
        line: "A debt payment doesn't cover its interest.",
        details: ["Pay more on it to see your net worth."],
        bars: [],
      };
    const up = last.net_cents >= (first.net_cents ?? 0);
    const details = [`Today ${money(first.net_cents ?? 0)}.`];
    if (out.debt_free_month)
      details.push(`Debt-free by ${monthName(out.debt_free_month as string)}.`);
    let prev = first.net_cents ?? 0;
    const rows = points.slice(1).map((p) => {
      const net = p.net_cents ?? 0;
      const change = net - prev;
      prev = net;
      return [when(p), money(net), `${change >= 0 ? "+" : "-"}${money(Math.abs(change))}`];
    });
    return {
      word: up ? "Up" : "Down",
      tone: up ? "good" : "bad",
      headline: dollars(last.net_cents),
      line: age
        ? `net worth at ${age + years}`
        : `net worth in ${years} ${years === 1 ? "year" : "years"}`,
      details,
      bars: [],
      chart: {
        x: points.map(when),
        series: [
          { label: "Net worth", tone: "a", values: points.map((p) => p.net_cents) },
          { label: "What you own", tone: "b", values: points.map((p) => p.assets_cents) },
          { label: "What you owe", tone: "debt", values: points.map((p) => p.debt_cents) },
        ],
      },
      table: { head: [age ? "Age" : "Year", "Net worth", "Change"], rows },
    };
  }),
};

/** Pay off debts (the old debt calculator) has its own form of rows; it lives on the page. */
export { compare };

export const SCENARIOS: Scenario[] = [
  grow,
  worth,
  retire,
  loan,
  savings,
  transfer,
  save,
  grows,
  emergency,
  subs,
];

export const GROUPS: { key: Group; title: string }[] = [
  { key: "grow", title: "Grow my money" },
  { key: "debt", title: "Get out of debt" },
  { key: "save", title: "Save for life events" },
];

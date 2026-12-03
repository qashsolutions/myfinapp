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
}

export interface Bar {
  label: string;
  value: number; // in the bar's own unit (months or cents)
  text: string;
  tone: "now" | "new";
}

export interface Result {
  word: string;
  tone: "good" | "bad" | "plain";
  line: string;
  details: string[];
  bars: Bar[];
}

export interface Problem {
  field: string;
  message: string;
}

export type Answer = { result: Result } | { problem: Problem };

export interface Scenario {
  key: string;
  tab: string;
  title: string;
  lede: string;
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
    line:
      sooner !== null && saved !== null
        ? `${span(sooner)} sooner · ${money(saved)} less interest`
        : "You get there. Today's payment never does.",
    details: [when, instead].filter(Boolean),
    bars,
  };
}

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
  tab: "One debt faster",
  title: "Pay one debt off faster",
  lede: "Add a little each month. See the months and interest you save.",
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
  tab: "Savings on debt",
  title: "Put savings toward a debt",
  lede: "One payment today. Then the same payment each month.",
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
  tab: "Balance transfer",
  title: "Move a balance to one lower rate",
  lede: "A transfer card or a loan. Fee and intro rate counted.",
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
  tab: "Save for something",
  title: "Save for something sooner",
  lede: "A trip, a car, a deposit. Add a little and see the date move.",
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
  tab: "A goal that grows",
  title: "A goal whose price goes up",
  lede: "College, a home. The price rises while your savings grow.",
  fields: [
    { id: "cost", label: "What it costs today, $", kind: "money", value: "40,000" },
    { id: "years", label: "Years from now", kind: "whole", value: "10" },
    { id: "rise", label: "Price rise a year, %", kind: "percent", value: "4" },
    { id: "saved", label: "Saved so far, $", kind: "money", value: "2,000", optional: true },
    { id: "ret", label: "Savings grow a year, %", kind: "percent", value: "5" },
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
  tab: "Cancel subscriptions",
  title: "Cancel a few subscriptions",
  lede: "Small monthly charges add up. See what they make in a year.",
  fields: [
    { id: "s1", label: "Subscription 1 a month, $", kind: "money", value: "17.99" },
    { id: "s2", label: "Subscription 2 a month, $", kind: "money", value: "10.99", optional: true },
    { id: "s3", label: "Subscription 3 a month, $", kind: "money", value: "", optional: true },
    { id: "s4", label: "Subscription 4 a month, $", kind: "money", value: "", optional: true },
    { id: "ret", label: "Saved instead grows a year, %", kind: "percent", value: "5" },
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
  tab: "Emergency fund",
  title: "How long would your savings last?",
  lede: "Months of must-pay costs covered, and when you reach your goal.",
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
  tab: "Retirement",
  title: "Savings by the age you stop working",
  lede: "At 3%, 5% and 7% a year. An illustration, not a promise.",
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
    return {
      word,
      tone,
      line: `About ${money(mid ?? 0)} at ${n("stop")}`,
      details,
      bars: [
        { label: "At 3%", value: low ?? 0, text: money(low ?? 0), tone: "now" },
        { label: "At 5%", value: mid ?? 0, text: money(mid ?? 0), tone: "new" },
        { label: "At 7%", value: high ?? 0, text: money(high ?? 0), tone: "new" },
      ],
    };
  }),
};

/** Pay off debts (the old debt calculator) has its own form of rows; it lives on the page. */
export { compare };

export const SCENARIOS: Scenario[] = [
  loan,
  savings,
  transfer,
  save,
  grows,
  subs,
  emergency,
  retire,
];

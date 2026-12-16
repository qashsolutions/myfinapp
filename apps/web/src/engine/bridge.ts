/**
 * Typed calls into the rules engine. Every number the app shows comes through here, carrying
 * the `rules_version` that produced it (docs/spec.md "Proving determinism").
 *
 * The engine runs in a Web Worker; where workers are unavailable (tests, very old browsers)
 * the same code runs inline, so results are identical either way.
 */

import type { EngineRequest, EngineResponse } from "@stackd/rules/engine";
import { compareText } from "@stackd/rules/text";
import { answer } from "./answer.ts";

export class EngineError extends Error {
  constructor(public readonly code: string) {
    super(code);
    this.name = "EngineError";
  }
}

export interface Transport {
  post(request: EngineRequest): void;
  onMessage(listener: (response: EngineResponse) => void): void;
  terminate(): void;
}

/** The worker as bridge.ts uses it: enough of `Worker` for a test to fake one. */
export interface WorkerLike {
  postMessage(request: EngineRequest): void;
  terminate(): void;
  onmessage: ((e: MessageEvent<EngineResponse>) => void) | null;
  onerror: ((e: ErrorEvent) => void) | null;
  onmessageerror: ((e: MessageEvent) => void) | null;
}

const newEngineWorker = (): WorkerLike =>
  new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });

/**
 * The engine in a Web Worker. If the worker fails to load (a missing chunk after an update, a
 * blocked script, no network) or errors, it is dropped and the engine runs inline from then on,
 * with every unanswered call sent again there, so no screen waits forever for a number.
 */
export function createWorkerTransport(make: () => WorkerLike = newEngineWorker): Transport {
  let listener: ((response: EngineResponse) => void) | null = null;
  const unanswered = new Map<number, EngineRequest>();
  let inline: Transport | null = null;
  let worker: WorkerLike | null = null;
  // A worker that has answered and then crashes is replaced by a fresh one (a few times), so
  // heavy calls stay off the page; one that never loads goes inline at once (October 27, 2026).
  let answered = false;
  let restarts = 0;

  const drop = () => {
    if (!worker) return;
    worker.onmessage = worker.onerror = worker.onmessageerror = null;
    worker.terminate();
    worker = null;
  };

  const toInline = () => {
    if (inline) return;
    drop();
    inline = createInlineTransport();
    inline.onMessage((r) => listener?.(r));
    const again = [...unanswered.values()];
    unanswered.clear();
    for (const request of again) inline.post(request);
  };

  const failed = () => {
    if (answered && restarts < MAX_RESTARTS) {
      restarts += 1;
      drop();
      if (start()) for (const request of unanswered.values()) worker?.postMessage(request);
      return;
    }
    toInline();
  };

  const start = (): boolean => {
    try {
      const w = make();
      w.onmessage = (e) => {
        answered = true;
        unanswered.delete(e.data.id);
        listener?.(e.data);
      };
      w.onerror = (e) => {
        e.preventDefault();
        failed();
      };
      w.onmessageerror = () => failed();
      worker = w;
      return true;
    } catch {
      toInline();
      return false;
    }
  };

  start();

  return {
    post: (request) => {
      if (!worker) toInline();
      if (inline) return inline.post(request);
      if (!worker) return;
      unanswered.set(request.id, request);
      worker.postMessage(request);
    },
    onMessage: (l) => {
      listener = l;
    },
    terminate: () => {
      worker?.terminate();
      inline?.terminate();
      unanswered.clear();
    },
  };
}

const MAX_RESTARTS = 3;

/** Runs the engine on the calling thread; identical answers, no worker. */
export function createInlineTransport(): Transport {
  let listener: ((response: EngineResponse) => void) | null = null;
  return {
    post: (request) => {
      const response = answer(request); // a bug rather than bad input fails just this call
      queueMicrotask(() => listener?.(response));
    },
    onMessage: (l) => {
      listener = l;
    },
    terminate: () => {
      listener = null;
    },
  };
}

type Json = Record<string, unknown>;
type Result = object;

export class Engine {
  private next = 1;
  private pending = new Map<number, { resolve: (v: Result) => void; reject: (e: Error) => void }>();
  /** The rules_version of the last answer; stamped on stored results. */
  rulesVersion: string | null = null;

  constructor(private readonly transport: Transport) {
    transport.onMessage((response) => {
      const waiting = this.pending.get(response.id);
      if (!waiting) return;
      this.pending.delete(response.id);
      this.rulesVersion = response.rules_version;
      if (response.ok) waiting.resolve(response.result);
      else waiting.reject(new EngineError(response.error));
    });
  }

  call<T extends Result = Json>(rule: string, input: Json): Promise<T> {
    const id = this.next++;
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, { resolve: (v) => resolve(v as T), reject });
      this.transport.post({ id, rule, input });
    });
  }

  terminate(): void {
    this.transport.terminate();
    this.pending.clear();
  }
}

function createEngine(): Engine {
  return new Engine(
    typeof Worker === "undefined" ? createInlineTransport() : createWorkerTransport(),
  );
}

export const engine: Engine = createEngine();

// Typed wrappers for the rules that exist today (money, dates). Later chunks add
// cashflow, budget, forecast, goals… next to their rule files.

/** "$1,234.56" → 123456 cents; throws EngineError("invalid_amount"). */
export async function parseAmount(text: string): Promise<number> {
  const { cents } = await engine.call<{ cents: number }>("money.parse_amount", { text });
  return cents;
}

export interface MonthBounds {
  start: string;
  end: string;
}

export async function monthBounds(asOf: string): Promise<MonthBounds> {
  return engine.call<MonthBounds>("dates.month_bounds", { as_of: asOf });
}

/** dates.days_until: whole days from `asOf` to `date` (negative when it's past). */
export async function daysUntil(asOf: string, date: string): Promise<number> {
  const { days } = await engine.call<{ days: number }>("dates.days_until", { as_of: asOf, date });
  return days;
}

export async function addMonths(date: string, months: number): Promise<string> {
  const { date: result } = await engine.call<{ date: string }>("dates.add_months", {
    date,
    months,
  });
  return result;
}

/**
 * The day a month view counts up to (invariant 38): today in this month, the last day of a past
 * month, the 1st of a month still to come. Never the 1st of a month that has begun, which would
 * leave out every entry after it.
 */
export async function monthViewAsOf(anyDay: string, today: string): Promise<string> {
  const b = await monthBounds(anyDay);
  if (compareText(b.end, today) < 0) return b.end;
  if (compareText(b.start, today) > 0) return b.start;
  return today;
}

// cashflow (chunk 1.3c)

export interface RuleEntry {
  id: string;
  date: string;
  amount_cents: number;
  direction: "in" | "out";
  is_transfer: boolean;
  category_id: string | null;
  category_kind: "expense" | "income" | null;
  account_id: string;
  /** Saved, not spent: a save-bucket category other than Debt payoff (`countsAsSaved`). */
  saved?: boolean;
  /** RULES_VERSION 0.58.0: the day it counts on, when the person moved pay to next month. */
  count_date?: string;
}

export interface MonthTotals {
  start: string;
  end: string;
  in_cents: number;
  out_cents: number;
  net_cents: number;
  /** Part of Out sent to saving; Spent = Out − Saved; Kept = In − Spent (RULES_VERSION 0.55.0). */
  saved_cents: number;
  spent_cents: number;
  kept_cents: number;
  transfers_out_cents: number;
  count: number;
  by_category: Array<{ category_id: string | null; out_cents: number }>;
  by_account: Array<{ account_id: string; in_cents: number; out_cents: number }>;
}

export async function monthTotals(asOf: string, entries: RuleEntry[]): Promise<MonthTotals> {
  return engine.call<MonthTotals>("cashflow.month_totals", { as_of: asOf, entries });
}

/** The same totals between two dates inclusive (fast-follow 6: the weekly recap's week). */
export async function periodTotals(
  start: string,
  end: string,
  entries: RuleEntry[],
): Promise<MonthTotals> {
  return engine.call<MonthTotals>("cashflow.period_totals", { start, end, entries });
}

// Fixed vs flexible (October 28, 2026): a rule entry plus its run mark and its category's bucket.
export interface FlexRuleEntry extends RuleEntry {
  is_recurring: boolean;
  bucket: "need" | "want" | "save" | null;
}

interface BucketCents {
  need: number;
  want: number;
  save: number;
  none: number;
}

export interface FixedFlexible {
  start: string;
  end: string;
  in_cents: number;
  out_cents: number;
  fixed_cents: number;
  flexible_cents: number;
  fixed_by_bucket: BucketCents;
  flexible_by_bucket: BucketCents;
  kept_cents: number;
  kept_rate_bps: number | null;
  by_category: Array<{
    category_id: string | null;
    bucket: "need" | "want" | "save" | null;
    fixed_cents: number;
    flexible_cents: number;
    out_cents: number;
  }>;
  room: Array<{ category_id: string | null; flexible_cents: number }>;
}

export async function fixedFlexible(
  start: string,
  end: string,
  entries: FlexRuleEntry[],
  overrides: FixedOverrides = {},
): Promise<FixedFlexible> {
  return engine.call<FixedFlexible>("cashflow.fixed_flexible", {
    start,
    end,
    entries,
    overrides,
  });
}

/** The person's own call per category (`settings` `fixed.override`; October 29, 2026). */
export type FixedOverrides = Record<string, "fixed" | "flexible">;

// Time ranges (October 20, 2026): a range split into weeks, months or quarters.
export type SeriesStepKind = "week" | "month" | "quarter";

export interface SeriesStep {
  start: string;
  end: string;
  in_cents: number;
  out_cents: number;
  net_cents: number;
  count: number;
}

export interface Series {
  start: string;
  end: string;
  step: SeriesStepKind;
  steps: SeriesStep[];
  in_cents: number;
  out_cents: number;
  net_cents: number;
  /** RULES_VERSION 0.55.0: saved, not spent; absent on a series stored before. */
  saved_cents?: number;
  kept_cents?: number;
  count: number;
  by_category: Array<{ category_id: string | null; out_cents: number }>;
  active_months: number;
  avg_in_cents: number | null;
  avg_out_cents: number | null;
  avg_net_cents: number | null;
  avg_kept_cents?: number | null;
  first_date: string | null;
}

export async function cashSeries(
  start: string,
  end: string,
  step: SeriesStepKind,
  entries: RuleEntry[],
): Promise<Series> {
  return engine.call<Series>("cashflow.series", { start, end, step, entries });
}

export async function netChange(netCents: number, previousNetCents: number): Promise<number> {
  const { delta_cents } = await engine.call<{ delta_cents: number }>("cashflow.net_change", {
    net_cents: netCents,
    previous_net_cents: previousNetCents,
  });
  return delta_cents;
}

export interface TransferPair {
  out_id: string;
  in_id: string;
  days_apart: number;
}

export async function matchTransfers(
  entries: RuleEntry[],
  windowDays = 5,
): Promise<TransferPair[]> {
  const { pairs } = await engine.call<{ pairs: TransferPair[] }>("cashflow.match_transfers", {
    entries,
    window_days: windowDays,
  });
  return pairs;
}

// budget (chunk 1.4)

export type Bucket = "need" | "want" | "save";

export async function budgetTargets(
  takeHomeCents: number,
  splitBps: Record<Bucket, number> | null = null,
): Promise<Record<Bucket, number>> {
  if (splitBps)
    return engine.call<Record<Bucket, number>>("budget.targets_split", {
      take_home_cents: takeHomeCents,
      split_bps: splitBps,
    });
  return engine.call<Record<Bucket, number>>("budget.targets_50_30_20", {
    take_home_cents: takeHomeCents,
  });
}

export async function monthlyTakeHome(amountCents: number, frequency: string): Promise<number> {
  const { cents } = await engine.call<{ cents: number }>("budget.monthly_take_home", {
    amount_cents: amountCents,
    frequency,
  });
  return cents;
}

export interface BudgetRuleEntry {
  date: string;
  amount_cents: number;
  direction: "in" | "out";
  is_transfer: boolean;
  category_id: string | null;
  bucket: Bucket | null;
}

export interface BudgetRuleLine {
  category_id: string;
  bucket: Bucket | null;
  planned_cents: number;
}

export interface BudgetSummary {
  start: string;
  end: string;
  method: string;
  take_home_cents: number;
  buckets: Array<{
    bucket: Bucket;
    planned_cents: number;
    spent_cents: number;
    left_cents: number;
  }>;
  categories: Array<{
    category_id: string;
    bucket: Bucket | null;
    planned_cents: number | null;
    spent_cents: number;
  }>;
  uncategorized_cents: number;
  total_spent_cents: number;
  left_to_assign_cents: number | null;
  kept_cents: number;
}

export async function budgetSummary(
  asOf: string,
  method: string,
  takeHomeCents: number,
  lines: BudgetRuleLine[],
  entries: BudgetRuleEntry[],
  splitBps: Record<Bucket, number> | null = null,
): Promise<BudgetSummary> {
  return engine.call<BudgetSummary>("budget.summary", {
    as_of: asOf,
    method,
    take_home_cents: takeHomeCents,
    lines,
    entries,
    ...(splitBps ? { split_bps: splitBps } : {}),
  });
}

export interface BudgetPaceLine {
  category_id: string;
  planned_cents: number;
  spent_cents: number;
}

export interface BudgetPace {
  month: string;
  days_left: number;
  items: Array<{ category_id: string; level_bps: number; spent_bps: number | null }>;
}

/** insights.age_of_money (December 5, 2026): how long money waited before it was spent. */
export async function ageOfMoney(
  asOf: string,
  entries: Array<{ date: string; amount_cents: number; direction: "in" | "out" }>,
  window: number,
): Promise<{ days: number | null; outflows: number; uncovered_cents: number }> {
  return engine.call("insights.age_of_money", { as_of: asOf, entries, window });
}

export interface RolloverMonth {
  month: string;
  carried_in_cents: number;
  available_cents: number;
  left_cents: number;
}

/** budget.rollover (December 5, 2026): what's left of each month carries into the next. */
export async function budgetRollover(
  months: Array<{ month: string; planned_cents: number; spent_cents: number }>,
): Promise<{ months: RolloverMonth[]; carry_out_cents: number }> {
  return engine.call("budget.rollover", { months });
}

/** budget.pace: the highest level of its plan each line's spending reached this month. */
export async function budgetPace(
  month: string,
  asOf: string,
  lines: BudgetPaceLine[],
  levelsBps: number[],
): Promise<BudgetPace> {
  return engine.call<BudgetPace>("budget.pace", {
    month,
    as_of: asOf,
    lines,
    levels_bps: levelsBps,
  });
}

/** budget.suggest (RULES_VERSION 0.59.0): a budget from the person's own whole months. */
export interface BudgetSuggestion {
  months: number;
  lines: Array<{ category_id: string; avg_cents: number; planned_cents: number }>;
  needs_cents: number;
  wants_cents: number;
  save_cents: number;
  left_cents: number;
  save_target_cents: number;
  short_cents: number;
  trims: Array<{
    category_id: string;
    from_cents: number;
    to_cents: number;
    cut_cents: number;
    yearly_cents: number;
  }>;
  short_after_cents: number;
}

export async function budgetSuggest(
  categories: Array<{
    category_id: string;
    bucket: "need" | "want" | "save";
    months_cents: number[];
  }>,
  takeHomeCents: number,
  config: { trim_max_bps: number; step_cents: number; max_trims: number },
): Promise<BudgetSuggestion> {
  return engine.call<BudgetSuggestion>("budget.suggest", {
    categories,
    take_home_cents: takeHomeCents,
    config,
  });
}

/** money.round_div: the one half-even division, for averages shown on screen. */
export async function roundDiv(numerator: number, denominator: number): Promise<number> {
  const { cents } = await engine.call<{ cents: number }>("money.round_div", {
    numerator,
    denominator,
  });
  return cents;
}

export async function ratioBps(part: number, whole: number): Promise<number | null> {
  const { bps } = await engine.call<{ bps: number | null }>("money.ratio_bps", { part, whole });
  return bps;
}

// goals (chunk 1.5)

export interface GoalRuleInput {
  kind: string;
  target_cents?: number | null;
  target_days?: number | null;
  start_date: string;
  end_date: string | null;
  baseline_cents?: number | null;
  period_spend_cents?: number | null;
}

export interface GoalEventInput {
  type: "deposit" | "withdrawal" | "balance_update" | "checkin";
  date: string;
  amount_cents?: number | null;
}

export interface GoalProgress {
  kind: string;
  current: number;
  target: number;
  remaining: number;
  progress_bps: number | null;
  display_bps: number;
  days_left: number | null;
  weeks_left: number | null;
  weekly_pace: number | null;
  status: "reached" | "overdue" | "active";
  end_date: string | null;
}

export async function goalProgress(
  goal: GoalRuleInput,
  events: GoalEventInput[],
  asOf: string,
): Promise<GoalProgress> {
  return engine.call<GoalProgress>("goals.progress", { goal, events, as_of: asOf });
}

/** How wide "on track" is (`settings` `goals.pace_band`; December 9, 2026). */
export type PaceBand =
  | { kind: "period" }
  | { kind: "two_periods" }
  | { kind: "cents"; cents: number };

export interface PaceGoalInput {
  kind: string;
  /** Cents, or days for a habit; null for an ongoing jar with no target. */
  target: number | null;
  /** `goals.progress` `current` (saved, paid off, baseline − spent, or days). */
  current: number;
  start_date: string;
  end_date: string | null;
  per_period?: number | null;
  periods_elapsed?: number | null;
  baseline_cents?: number | null;
  restarted_at?: string | null;
  restart_base?: number | null;
  paused?: boolean;
}

export interface PaceStatus {
  status: "paused" | "ongoing" | "reached" | "overdue" | "start" | "behind" | "on_track" | "ahead";
  expected: number | null;
  actual: number | null;
  /** Ahead (+) or behind (−) the plan, in cents (days for a habit). */
  gap: number | null;
  band: number | null;
  finish_date: string | null;
}

/** Ahead / On track / Behind on the goal's own plan (`goals.pace_status`). */
export async function paceStatus(
  goal: PaceGoalInput,
  asOf: string,
  band: PaceBand,
): Promise<PaceStatus> {
  return engine.call<PaceStatus>("goals.pace_status", { goal, as_of: asOf, band });
}

// fast-follow 3: cadence plan, ongoing streak, milestones

export interface GoalPlanInput {
  kind: string;
  target_cents: number | null;
  start_date: string;
  end_date: string | null;
  cadence: string;
  per_period_cents?: number | null;
}

export interface GoalPlan {
  remaining_cents: number;
  periods_left: number | null;
  per_period_cents: number | null;
  finish_date: string | null;
  next_date: string;
  needs_amount: boolean;
}

export async function goalPlan(
  goal: GoalPlanInput,
  events: GoalEventInput[],
  asOf: string,
  schedule: PaySchedule | null = null,
): Promise<GoalPlan> {
  return engine.call<GoalPlan>("goals_custom.plan", { goal, events, as_of: asOf, schedule });
}

export interface GoalStreak {
  total_cents: number;
  streak: number;
  periods_complete: number;
  current: { start: string; end: string; saved_cents: number; met: boolean; paused: boolean };
}

export async function goalStreak(
  goal: {
    kind: string;
    start_date: string;
    cadence: string;
    per_period_cents: number;
    pauses?: Array<{ start: string; end: string | null }>;
  },
  events: GoalEventInput[],
  asOf: string,
  schedule: PaySchedule | null = null,
): Promise<GoalStreak> {
  return engine.call<GoalStreak>("goals_custom.streak", { goal, events, as_of: asOf, schedule });
}

export interface MilestoneResult {
  bps: number;
  target_cents: number;
  reached: boolean;
}

export async function goalMilestones(
  targetCents: number,
  currentCents: number,
  checkpointsBps: number[],
): Promise<MilestoneResult[]> {
  const { milestones } = await engine.call<{ milestones: MilestoneResult[] }>(
    "goals_custom.milestones",
    { target_cents: targetCents, current_cents: currentCents, checkpoints_bps: checkpointsBps },
  );
  return milestones;
}

export async function spendLessBaseline(
  estimateCents: number,
  previousMonthsCents: number[],
): Promise<number> {
  const { baseline_cents } = await engine.call<{ baseline_cents: number }>(
    "goals.spend_less_baseline",
    {
      estimate_cents: estimateCents,
      previous_months_cents: previousMonthsCents,
    },
  );
  return baseline_cents;
}

export interface CustomJar {
  goal: {
    kind: "save";
    title: string;
    target_cents: number;
    start_date: string;
    end_date: string | null;
  };
  days_left: number | null;
  weeks_left: number | null;
  weekly_pace: number | null;
}

/** A jar with the user's own name, amount and date; throws `EngineError` with the rule's code. */
export async function customJar(
  name: string,
  targetCents: number,
  endDate: string | null,
  asOf: string,
): Promise<CustomJar> {
  return engine.call<CustomJar>("goals_custom.jar", {
    name,
    target_cents: targetCents,
    end_date: endDate,
    as_of: asOf,
  });
}

export interface RankMemberInput {
  id: string;
  progress_bps: number;
  reached_at: string | null;
  has_events: boolean;
}

interface RankedMember {
  id: string;
  rank: number;
  progress_bps: number;
  reached_at: string | null;
}

export interface Ranking {
  ranked: RankedMember[];
  hidden: string[];
}

/** Leaderboard order: percent of own target, ties by earliest reach; no events yet = hidden. */
export async function rankMembers(members: RankMemberInput[]): Promise<Ranking> {
  return engine.call<Ranking>("groups.rank", { members });
}

// household (chunk 1.16)

export interface ContributionEvent {
  member_id: string;
  type: "deposit" | "withdrawal" | "balance_update" | "checkin";
  amount_cents: number | null;
}

export interface Split {
  contributions: Array<{ member_id: string; cents: number }>;
  total_cents: number;
}

/** A shared jar split by who deposited what; leaving keeps each member's own part. */
export async function splitContributions(
  events: ContributionEvent[],
  members: string[],
): Promise<Split> {
  return engine.call<Split>("household.split_contributions", { events, members });
}

export interface CombinedTotals {
  in_cents: number;
  out_cents: number;
  net_cents: number;
  members: number;
}

/** The household's In / Out / Net from each member's month totals; totals only. */
export async function combineTotals(
  summaries: Array<{ member_id: string; in_cents: number; out_cents: number }>,
): Promise<CombinedTotals> {
  return engine.call<CombinedTotals>("household.combine_totals", { summaries });
}

export type PaySchedule =
  | { kind: "every_n_days"; anchor: string; n: number }
  | { kind: "monthly_days"; days: number[] };

/** Cadence periods from `asOf` until `deadline` (0 when the deadline is not ahead). */
export async function periodsUntil(
  asOf: string,
  deadline: string,
  cadence: string,
  schedule: PaySchedule | null = null,
): Promise<number> {
  const { periods } = await engine.call<{ periods: number }>("dates.periods_until", {
    as_of: asOf,
    deadline,
    cadence,
    schedule,
  });
  return periods;
}

export async function nextPaydays(
  asOf: string,
  schedule: PaySchedule,
  count: number,
): Promise<string[]> {
  const { dates } = await engine.call<{ dates: string[] }>("dates.next_paydays", {
    as_of: asOf,
    schedule,
    count,
  });
  return dates;
}

export interface RecurringRuleEntry {
  id: string;
  date: string;
  amount_cents: number;
  direction: "in" | "out";
  is_transfer: boolean;
  payee: string;
}

export interface DetectedSeries {
  payee: string;
  kind: "bill" | "income";
  direction: "in" | "out";
  expected_cents: number;
  /** "semimonthly" (twice a month) is a suggestion only: confirmed as one monthly series per day. */
  interval: "weekly" | "biweekly" | "semimonthly" | "monthly" | "quarterly" | "yearly";
  /** A monthly, quarterly or yearly run's usual day of the month (31 = the last day). */
  day: number | null;
  /** Twice a month: the two days (31 = the last day). */
  days: number[] | null;
  last_date: string;
  next_date: string;
  occurrences: number;
  entry_ids: string[];
  /** One of two or more plans from one merchant, told apart by price (RULES_VERSION 0.69.0). */
  price_band?: true;
}

export async function detectRecurring(
  entries: RecurringRuleEntry[],
  asOf: string,
): Promise<DetectedSeries[]> {
  const { series } = await engine.call<{ series: DetectedSeries[] }>("recurring.detect", {
    entries,
    as_of: asOf,
  });
  return series;
}

interface YearlyCostItem {
  id: string;
  label: string;
  yearly_cents: number;
  monthly_cents: number;
}

export interface YearlyCost {
  items: YearlyCostItem[];
  yearly_cents: number;
  monthly_cents: number;
}

/** recurring.yearly_cost: each recurring charge's cost a year and a month, highest first. */
export async function yearlyCost(
  series: Array<{ id: string; label: string; interval: string; expected_cents: number }>,
): Promise<YearlyCost> {
  return engine.call<YearlyCost>("recurring.yearly_cost", { series });
}

// Subscription check (October 28, 2026): facts from the person's own charges, and when to ask.
export interface SubscriptionCheckInput {
  id: string;
  label: string;
  payee: string;
  interval: string;
  expected_cents: number;
  next_date: string;
  checked_at: string | null;
  charges: Array<{ date: string; cents: number }>;
  /** The person's own kind (October 29, 2026): wins over the table; "other" = no kind. */
  own_kind?: string | null;
}

export interface SubscriptionCheckItem {
  id: string;
  label: string;
  kind: string | null;
  ask: boolean;
  price_rise: { from_cents: number; to_cents: number; date: string } | null;
  renewal: { date: string; cents: number } | null;
  trial_turned_charge: { trial_cents: number; cents: number; date: string } | null;
  yearly_cents: number;
  monthly_cents: number;
}

export interface SubscriptionCheck {
  items: SubscriptionCheckItem[];
  duplicates: Array<{ kind: string; count: number; monthly_total_cents: number; ids: string[] }>;
  /** Where the money goes by kind; kind null = the subscriptions with no kind. */
  by_kind: Array<{
    kind: string | null;
    count: number;
    yearly_cents: number;
    monthly_cents: number;
    ids: string[];
  }>;
}

export async function subscriptionCheck(
  asOf: string,
  subscriptions: SubscriptionCheckInput[],
  kinds: Array<{ match: string; kind: string }>,
  thresholds: Record<string, number>,
  /** The person's own words, tried before `kinds` in this order (first match wins). */
  ownWords: Array<{ match: string; kind: string }> = [],
  /** The person's own kind ids (their names stay on the device). */
  ownKinds: string[] = [],
): Promise<SubscriptionCheck> {
  return engine.call<SubscriptionCheck>("recurring.subscription_check", {
    as_of: asOf,
    subscriptions,
    kinds,
    thresholds,
    own_words: ownWords,
    own_kinds: ownKinds,
  });
}

export interface SpendingRuleEntry {
  date: string;
  amount_cents: number;
  direction: "in" | "out";
  is_transfer: boolean;
  is_recurring: boolean;
}

export interface TypicalDaily {
  cents_per_day: number;
  basis: "history" | "budget" | "none";
  days_of_history: number;
}

export async function typicalDailySpending(
  entries: SpendingRuleEntry[],
  asOf: string,
  fallbackMonthlyCents: number,
): Promise<TypicalDaily> {
  return engine.call<TypicalDaily>("forecast.typical_daily_spending", {
    entries,
    as_of: asOf,
    fallback_monthly_cents: fallbackMonthlyCents,
  });
}

export interface StartBalance {
  balance_cents: number | null;
  as_of: string | null;
  entries_since: number;
}

export async function startBalance(
  anchor: { as_of: string; balance_cents: number } | null,
  entries: Array<{ date: string; amount_cents: number; direction: "in" | "out" }>,
  /** The last day counted (today for a balance now); null counts every entry after the anchor. */
  through: string | null = null,
): Promise<StartBalance> {
  return engine.call<StartBalance>("forecast.start_balance", { anchor, entries, through });
}

export interface SeriesInput {
  id: string;
  payee: string;
  kind: "bill" | "income";
  expected_cents: number;
  /** A fixed cadence, or the person's own "weeks:N" / "months:N" (RULES_VERSION 0.69.0). */
  interval:
    | "weekly"
    | "biweekly"
    | "monthly"
    | "quarterly"
    | "yearly"
    | `weeks:${number}`
    | `months:${number}`;
  next_date: string;
  /** The day of the month a monthly series keeps (31 = the last day); forecast.upcoming. */
  day?: number;
}

export interface UpcomingItem {
  date: string;
  series_id: string;
  payee: string;
  kind: "bill" | "income";
  amount_cents: number;
  matched: boolean;
  entry_id: string | null;
}

export interface Upcoming {
  start: string;
  end: string;
  items: UpcomingItem[];
}

export async function upcomingItems(
  series: SeriesInput[],
  entries: RecurringRuleEntry[],
  asOf: string,
  days: number,
): Promise<Upcoming> {
  return engine.call<Upcoming>("forecast.upcoming", { series, entries, as_of: asOf, days });
}

export interface Projection {
  days: Array<{ date: string; balance_cents: number }>;
  lowest_cents: number;
  lowest_date: string;
  end_cents: number;
  shortfall: boolean;
  short_by_cents: number;
  first_short_date: string | null;
}

export async function projectBalance(
  asOf: string,
  startBalanceCents: number,
  dailyCents: number,
  upcoming: UpcomingItem[],
  bufferCents: number,
  days: number,
): Promise<Projection> {
  return engine.call<Projection>("forecast.project", {
    as_of: asOf,
    start_balance_cents: startBalanceCents,
    daily_cents: dailyCents,
    upcoming,
    buffer_cents: bufferCents,
    days,
  });
}

/** Merchant text the way the rules compare it: trimmed, single spaces, ASCII upper-case. */
export async function cleanDescription(text: string): Promise<string> {
  const { text: cleaned } = await engine.call<{ text: string }>("fingerprint.clean_description", {
    text,
  });
  return cleaned;
}

/**
 * One merchant, one key (owner, October 29, 2026): "NETFLIX", "netflix" and "Netflix.com" are
 * all NETFLIX. For matching only; never shown, never in a fingerprint.
 */
export async function merchantKey(text: string): Promise<string> {
  const { key } = await engine.call<{ key: string }>("fingerprint.merchant_key", { text });
  return key;
}

/**
 * Whether a category rule's text ("Always put X in …") matches a description exactly as the
 * categorizer reads it: a whole word, in the cleaned text or its merchant key (invariant 50).
 * The screens that move entries along with a new rule use this, so they never disagree with the
 * next import.
 */
export async function matchesRule(description: string, match: string): Promise<boolean> {
  if (!match.trim()) return false;
  const r = await engine.call<{ matched_by: string | null }>("categorize.match", {
    description,
    direction: "out",
    user_rules: [{ match, category_id: "rule" }],
    keywords: { transfer: [], keywords: [] },
  });
  return r.matched_by === "user";
}

/** Merchant keys for many texts, each text asked once. */
export async function merchantKeys(texts: Iterable<string>): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (const text of texts) if (!out.has(text)) out.set(text, await merchantKey(text));
  return out;
}

export async function addDays(date: string, days: number): Promise<string> {
  const r = await engine.call<{ date: string }>("dates.add_days", { date, days });
  return r.date;
}

export async function pctOf(cents: number, bps: number): Promise<number> {
  const r = await engine.call<{ cents: number }>("money.pct_of", { cents, bps });
  return r.cents;
}

export interface NextMoveFacts {
  shortfall: { short_by_cents: number; date: string } | null;
  take_home_cents: number | null;
  /** Rows this month to confirm on Check (RULES_VERSION 0.60.0). */
  check_rows?: number;
  /** This month's spending with no category (RULES_VERSION 0.61.0). */
  unsorted?: { count: number; share_bps: number } | null;
  payday: {
    paycheck_cents: number;
    suggested_cents: number;
    set_aside_this_period: boolean;
  } | null;
  emergency_saved_cents: number | null;
  max_apr_bps: number | null;
  next_bill: { label: string; date: string; amount_cents: number } | null;
  runway_tenths: number | null;
  behind_goal?: {
    id: string;
    title: string;
    per_period_cents: number;
    behind_cents: number;
  } | null;
  /** November 30, 2026: money over plan or usual, put on the first debt (RULES_VERSION 0.57.0). */
  debt_move?: {
    label: string;
    category: string;
    amount_cents: number;
    months_sooner: number;
    interest_saved_cents: number;
  } | null;
}

export interface NextMove {
  id:
    | "shortfall"
    | "debt_move"
    | "set_pay"
    | "payday_set_aside"
    | "starter_fund"
    | "high_apr"
    | "bill_due"
    | "grow_runway"
    | "goal_behind_pace"
    | "start_goal";
  params: Record<string, unknown>;
}

export interface NextMoveConfig {
  version: number;
  order: string[];
  thresholds: Record<string, number>;
}

export async function nextMove(
  facts: NextMoveFacts,
  config: NextMoveConfig,
  asOf: string,
): Promise<NextMove> {
  return engine.call<NextMove>("next_move.pick", { facts, config, as_of: asOf });
}

export interface SetAside {
  set_aside_cents: number;
  target_cents: number | null;
  progress_bps: number | null;
  paydays: Array<{ date: string; set_aside: boolean; due: boolean }>;
  paydays_so_far: number;
  paydays_set_aside: number;
}

export async function setAside(
  deposits: Array<{ date: string; amount_cents: number }>,
  asOf: string,
  targetCents: number | null,
  paydays: string[],
): Promise<SetAside> {
  return engine.call<SetAside>("next_move.set_aside", {
    deposits,
    as_of: asOf,
    target_cents: targetCents,
    paydays,
  });
}

export async function paydayNudge(
  paycheckCents: number,
  targetCents: number | null,
  monthlyTakeHomeCents: number,
  shareBps: number,
): Promise<number> {
  const r = await engine.call<{ cents: number }>("next_move.payday_nudge", {
    paycheck_cents: paycheckCents,
    target_cents: targetCents,
    monthly_take_home_cents: monthlyTakeHomeCents,
    share_bps: shareBps,
  });
  return r.cents;
}

interface EmergencyMilestone {
  key: "starter" | "one_month" | "target";
  target_cents: number;
  progress_bps: number;
  reached: boolean;
  eta_months: number | null;
  months?: number;
}

export interface EmergencySummary {
  saved_cents: number;
  essentials_cents: number;
  runway_tenths: number | null;
  target_months: number;
  monthly_plan_cents: number;
  milestones: EmergencyMilestone[];
}

export interface NetWorthInputItem {
  id: string;
  kind: "asset" | "debt";
  group: string;
  value_cents: number;
}

export interface NetWorthSummary {
  assets_cents: number;
  debts_cents: number;
  net_cents: number;
  debt_share_bps: number | null;
  change_cents: number | null;
  groups: Array<{ kind: "asset" | "debt"; group: string; total_cents: number; count: number }>;
}

/** networth.summary: what you own minus what you owe (October 19, 2026). */
export async function netWorthSummary(
  items: NetWorthInputItem[],
  previousNetCents: number | null,
): Promise<NetWorthSummary> {
  return engine.call<NetWorthSummary>("networth.summary", {
    items,
    previous_net_cents: previousNetCents,
  });
}

export interface TopSpending {
  largest: Array<{ id: string; date: string; amount_cents: number; payee: string | null }>;
  merchants: Array<{
    key: string;
    name: string;
    count: number;
    total_cents: number;
    last_date: string;
  }>;
  count: number;
}

/** insights.top_spending: the biggest amounts out and the merchants paid most often. */
export async function topSpending(
  start: string,
  end: string,
  entries: Array<{
    id: string;
    date: string;
    amount_cents: number;
    direction: "in" | "out";
    is_transfer: boolean;
    payee: string | null;
  }>,
  limit: number,
): Promise<TopSpending> {
  return engine.call<TopSpending>("insights.top_spending", { start, end, entries, limit });
}

export interface NetWorthHistoryAccount {
  id: string;
  anchors: Array<{ as_of: string; balance_cents: number }>;
  entries: Array<{ date: string; amount_cents: number; direction: "in" | "out" }>;
}

export interface NetWorthPoint {
  date: string;
  assets_cents: number | null;
  debts_cents: number | null;
  net_cents: number | null;
  partial: boolean;
}

/** networth.history: net worth on each date, rebuilt from balance points and entries. */
export async function netWorthHistory(
  dates: string[],
  accounts: NetWorthHistoryAccount[],
  items: Array<{ id: string; kind: "asset" | "debt"; value_cents: number; since: string }>,
): Promise<{ points: NetWorthPoint[]; change_cents: number | null }> {
  return engine.call<{ points: NetWorthPoint[]; change_cents: number | null }>("networth.history", {
    dates,
    accounts,
    items,
  });
}

export async function emergencySummary(
  savedCents: number,
  essentialsCents: number,
  targetMonths: number,
  monthlyPlanCents: number,
): Promise<EmergencySummary> {
  return engine.call<EmergencySummary>("emergency.summary", {
    saved_cents: savedCents,
    essentials_cents: essentialsCents,
    target_months: targetMonths,
    monthly_plan_cents: monthlyPlanCents,
  });
}

export interface DebtInput {
  id: string;
  label: string;
  balance_cents: number;
  apr_bps: number;
  min_payment_cents: number;
}

export interface AvalancheOrder {
  order: Array<DebtInput & { rank: number }>;
  total_balance_cents: number;
  total_min_payment_cents: number;
  max_apr_bps: number | null;
}

export async function avalancheOrder(debts: DebtInput[]): Promise<AvalancheOrder> {
  return engine.call<AvalancheOrder>("bills.avalanche_order", { debts });
}

interface PayoffDebt {
  id: string;
  label: string;
  rank: number;
  payoff_month: string | null; // YYYY-MM
  months: number | null;
  interest_cents: number | null;
}

export interface PayoffPlan {
  stalled: boolean;
  months: number | null;
  debt_free_month: string | null;
  monthly_budget_cents: number;
  total_interest_cents: number | null;
  total_paid_cents: number | null;
  series_cents: number[];
  order: PayoffDebt[];
}

/** "avalanche" = highest rate first (the default); "snowball" = smallest balance first. */
export type PayoffOrder = "avalanche" | "snowball";

/** The plan month by month with a fixed budget of every minimum plus `extraCents` (fast-follow
 * 1), in the order the person picked (October 28, 2026). */
export async function payoffPlan(
  debts: DebtInput[],
  extraCents: number,
  asOf: string,
  order: PayoffOrder = "avalanche",
): Promise<PayoffPlan> {
  return engine.call<PayoffPlan>("bills.payoff_plan", {
    debts,
    extra_cents: extraCents,
    as_of: asOf,
    order,
  });
}

export interface LaterProjection {
  years: number;
  points: Array<{ age: number; contributed_cents: number; balances_cents: number[] }>;
  at_retirement_cents: number[];
  middle_index: number;
  target_cents: number;
  reaches_target: boolean | null;
  monthly_needed_cents: number | null;
}

/** growth.history: the plan replayed through every run of past years (December 7, 2026). */
export interface PastMarkets {
  windows: Array<{ start_year: number; end_cents: number; reached: boolean }>;
  count: number;
  reached_count: number;
  short_years: number[];
  worst: { start_year: number; end_cents: number } | null;
  best: { start_year: number; end_cents: number } | null;
  median_cents: number | null;
}

export async function growthHistory(input: {
  years: number;
  start_cents: number;
  yearly_add_cents: number;
  target_cents: number;
  returns: Array<{ year: number; bps: number }>;
}): Promise<PastMarkets> {
  return engine.call<PastMarkets>("growth.history", input);
}

/** growth.projection: savings by age at up to three rates the person sets (October 25, 2026). */
export async function growthProjection(input: {
  age_now: number;
  retire_age: number;
  start_cents: number;
  monthly_cents: number;
  rates_bps: number[];
  target_cents: number;
}): Promise<LaterProjection> {
  return engine.call<LaterProjection>("growth.projection", input);
}

export interface GrowPlan {
  months: number;
  cost_months: number;
  future_cost_cents: number;
  saved_grows_to_cents: number;
  monthly_needed_cents: number;
  already_enough: boolean;
}

/** growth.goal_plan: a jar whose cost rises while what's saved grows (October 28, 2026). */
export async function growGoalPlan(input: {
  today_cost_cents: number;
  cost_rise_bps: number;
  return_bps: number;
  saved_cents: number;
  as_of: string;
  target_date: string;
  priced_on?: string | null;
}): Promise<GrowPlan> {
  return engine.call<GrowPlan>("growth.goal_plan", input);
}

interface GrowReachPoint {
  month: string; // YYYY-MM
  months: number;
  cost_cents: number;
  saved_cents: number;
}

export interface GrowReach {
  months: number;
  target_cost_cents: number;
  at_target_cents: number;
  short_by_cents: number;
  reaches_by_target: boolean;
  reach_months: number | null;
  reach_month: string | null; // YYYY-MM
  points: GrowReachPoint[];
}

/**
 * growth.goal_reach (October 29, 2026): what a chosen monthly amount does for a goal that grows:
 * the month it reaches the cost (within 65 years), how far short at the date, and yearly points
 * of the cost and the savings for the chart.
 */
export async function growGoalReach(input: {
  today_cost_cents: number;
  cost_rise_bps: number;
  return_bps: number;
  saved_cents: number;
  monthly_cents: number;
  as_of: string;
  target_date: string;
  priced_on?: string | null;
}): Promise<GrowReach> {
  return engine.call<GrowReach>("growth.goal_reach", input);
}

export interface GrowPace {
  months_in: number;
  expected_cents: number;
  status: "ahead" | "on_track" | "behind";
}

/** growth.goal_pace: deposits so far against the plan's monthly amount. */
export async function growGoalPace(input: {
  plan_monthly_cents: number;
  deposited_cents: number;
  start_date: string;
  as_of: string;
}): Promise<GrowPace> {
  return engine.call<GrowPace>("growth.goal_pace", input);
}

interface WhatIfSide {
  months: number | null;
  debt_free_month: string | null;
  interest_cents: number | null;
}

export interface WhatIfDebt {
  before: WhatIfSide;
  after: WhatIfSide;
  months_sooner: number | null;
  interest_saved_cents: number | null;
  status: "sooner" | "same" | "stalled";
}

export interface WhatIfLumpSum extends WhatIfDebt {
  applied: Array<{ id: string; cents: number }>;
  unused_cents: number;
}

/** whatif.lump_sum: one payment today down the payoff plan's order (November 16, 2026). */
export async function whatIfLumpSum(
  debts: DebtInput[],
  extraCents: number,
  lumpCents: number,
  asOf: string,
  order: PayoffOrder | null = null,
): Promise<WhatIfLumpSum> {
  return engine.call<WhatIfLumpSum>("whatif.lump_sum", {
    debts,
    extra_cents: extraCents,
    lump_cents: lumpCents,
    as_of: asOf,
    ...(order ? { order } : {}),
  });
}

/** whatif.debt: the payoff plan with today's extra, then with `addCents` more a month. */
export async function whatIfDebt(
  debts: DebtInput[],
  extraCents: number,
  addCents: number,
  asOf: string,
  order: PayoffOrder | null = null,
): Promise<WhatIfDebt> {
  return engine.call<WhatIfDebt>("whatif.debt", {
    debts,
    extra_cents: extraCents,
    add_cents: addCents,
    as_of: asOf,
    ...(order ? { order } : {}),
  });
}

export interface ProjectedAsset {
  id: string;
  label: string;
  value_cents: number;
  growth_bps: number;
  monthly_cents?: number;
}

interface ProjectionPoint {
  year: number;
  month: string; // YYYY-MM
  assets_cents: number;
  /** null after year 0 when the payoff plan stalls. */
  debt_cents: number | null;
  net_cents: number | null;
  by_asset_cents: number[];
}

export interface NetWorthProjection {
  stalled: boolean;
  debt_free_month: string | null;
  points: ProjectionPoint[];
}

/** networth.projection: what you own grows monthly, debts follow the payoff plan, a year at a time. */
export async function netWorthProjection(
  assets: ProjectedAsset[],
  debts: DebtInput[],
  extraCents: number,
  years: number,
  asOf: string,
  order: PayoffOrder | null = null,
): Promise<NetWorthProjection> {
  return engine.call<NetWorthProjection>("networth.projection", {
    assets,
    debts,
    extra_cents: extraCents,
    years,
    as_of: asOf,
    ...(order ? { order } : {}),
  });
}

export interface WhatIfGoal {
  months_now: number | null;
  months_new: number | null;
  finish_now: string | null; // YYYY-MM
  finish_new: string | null;
  months_sooner: number | null;
  status: "sooner" | "same" | "never";
}

/** whatif.goal: months to fill a jar at today's pace and with `addCents` more a month. */
export async function whatIfGoal(
  remainingCents: number,
  perMonthCents: number,
  addCents: number,
  asOf: string,
): Promise<WhatIfGoal> {
  return engine.call<WhatIfGoal>("whatif.goal", {
    remaining_cents: remainingCents,
    per_month_cents: perMonthCents,
    add_cents: addCents,
    as_of: asOf,
  });
}

/** whatif.plan (December 2, 2026): the person's own plan run as it is and with every change. */
type PlanChangeKind = "spend_less" | "raise" | "cancel" | "debt_extra" | "save_more" | "lump";

export interface PlanChange {
  kind: PlanChangeKind;
  amount_cents: number;
  from_savings?: boolean;
}

interface WhatIfPlanSide {
  stalled: boolean;
  months_to_debt_free: number | null;
  debt_free_month: string | null;
  interest_cents: number | null;
  savings_cents: number;
  points: { month: number; debt_cents: number | null; savings_cents: number }[];
}

export interface WhatIfPlan {
  before: WhatIfPlanSide;
  after: WhatIfPlanSide;
  months_sooner: number | null;
  interest_saved_cents: number | null;
  savings_more_cents: number;
  status: "no_debt" | "stalled" | "sooner" | "same";
}

export async function whatIfPlan(input: {
  debts: DebtInput[];
  extraCents: number;
  savingsCents: number;
  saveCents: number;
  returnBps: number;
  months: number;
  changes: PlanChange[];
  asOf: string;
  order: PayoffOrder | null;
  freedTo: "debts" | "savings";
}): Promise<WhatIfPlan> {
  return engine.call<WhatIfPlan>("whatif.plan", {
    debts: input.debts,
    extra_cents: input.extraCents,
    savings_cents: input.savingsCents,
    save_cents: input.saveCents,
    return_bps: input.returnBps,
    months: input.months,
    changes: input.changes,
    as_of: input.asOf,
    ...(input.order ? { order: input.order } : {}),
    freed_to: input.freedTo,
  });
}

/** A one-change candidate (the month review): amounts over `months` months, scaled to a year. */
export interface OneChangeCandidate {
  kind: "over_plan" | "subscription_check" | "debt_interest";
  amounts_cents: number[];
  months: number;
}

export interface OneChangePick {
  index: number;
  kind: OneChangeCandidate["kind"];
  yearly_cents: number;
}

/** insights.one_change (October 28, 2026): the candidate worth the most a year, or null. */
export async function oneChange(
  candidates: OneChangeCandidate[],
  order: string[],
): Promise<{ pick: OneChangePick | null }> {
  return engine.call<{ pick: OneChangePick | null }>("insights.one_change", { candidates, order });
}

export interface AlertInputs {
  now_local: string;
  upcoming: Array<{ series_id: string; date: string; kind: "bill" | "income"; matched: boolean }>;
  shortfall: { first_short_date: string; short_by_cents: number } | null;
  challenges: Array<{ group_id: string; end_date: string }>;
  goals: Array<{
    id: string;
    kind: "save";
    start_date: string;
    end_date: string;
    target_cents: number;
    current_cents: number;
  }>;
  milestones: Array<{ goal_id: string; key: string }>;
  /** Crossed budget levels: a 16-letter tag (alerts.tag), never the category or an amount. */
  budget: Array<{ tag: string; level_bps: number }>;
  /** Each credit card's whole months (credit.card_trend), keyed by a 16-letter tag only. */
  cards?: Array<{
    tag: string;
    months: Array<{ month: string; spent_cents: number; paid_cents: number }>;
  }>;
  prefs: Record<
    string,
    { enabled: boolean; lead_days?: number; time?: string; periods?: number; day?: number }
  >;
}

export interface ScheduledAlert {
  type: string;
  due_local: string;
  dedupe_key: string;
}

/** Which alerts are due in the next 30 days: dates, types and keys, nothing else. */
export async function alertsSchedule(inputs: AlertInputs): Promise<{ alerts: ScheduledAlert[] }> {
  return engine.call<{ alerts: ScheduledAlert[] }>("alerts.schedule", { inputs });
}

/** alerts.tag: 16 letters from `salt:value`, so a key never names what it is about. */
export async function alertsTag(value: string, salt: string): Promise<string> {
  const { tag } = await engine.call<{ tag: string }>("alerts.tag", { value, salt });
  return tag;
}

// insights (fast-follow 8): arithmetic over the device's own history; thresholds from config.

export interface SafeToSpend {
  safe_cents: number;
  per_day_cents: number;
  until: string;
  days: number;
  lowest_cents: number;
  lowest_date: string;
  /** The payday the window ends the day before; null for the `until` window. */
  payday: string | null;
  /**
   * pay_period: through the day before the payday after next (two paydays known, October 29,
   * 2026); payday: through the day before the next payday (one known); until: no payday known.
   */
  window: "pay_period" | "payday" | "until";
}

/** `paydays`: the expected paydays ahead (the rule keeps those after `asOf`, once each). */
export async function safeToSpend(
  days: Array<{ date: string; balance_cents: number }>,
  bufferCents: number,
  asOf: string,
  until: string,
  paydays: string[] | null = null,
): Promise<SafeToSpend> {
  return engine.call<SafeToSpend>("insights.safe_to_spend", {
    days,
    buffer_cents: bufferCents,
    as_of: asOf,
    until,
    paydays,
  });
}

export interface UsualFlag {
  category_id: string;
  current_cents: number;
  usual_cents: number;
  increase_cents: number;
}

export async function vsUsual(
  asOf: string,
  entries: RuleEntry[],
  thresholds: Record<string, number>,
  months: number,
  historyFrom: string | null = null,
): Promise<{ months_used: number; flagged: UsualFlag[] }> {
  return engine.call("insights.vs_usual", {
    as_of: asOf,
    entries,
    thresholds,
    months,
    history_from: historyFrom,
  });
}

interface LumpyBill {
  payee: string;
  interval: string;
  due_date: string;
  amount_cents: number;
  months_to_save: number;
  per_month_cents: number;
}

export interface LumpyBills {
  bills: LumpyBill[];
  months: Array<{ month: string; total_cents: number; big: boolean }>;
}

export async function lumpyBills(
  asOf: string,
  series: Array<{
    payee: string;
    kind: "bill" | "income";
    expected_cents: number;
    interval: string;
    next_date: string;
  }>,
  thresholds: Record<string, number>,
  months: number,
): Promise<LumpyBills> {
  return engine.call<LumpyBills>("insights.lumpy_bills", {
    as_of: asOf,
    series,
    thresholds,
    months,
  });
}

export interface SeasonalFlag {
  month: string;
  last_year_month: string;
  last_year_cents: number;
  usual_cents: number;
  increase_cents: number;
}

export async function seasonalSpikes(
  asOf: string,
  entries: RuleEntry[],
  thresholds: Record<string, number>,
  historyFrom: string | null = null,
): Promise<{ months_of_history: number; flagged: SeasonalFlag[] }> {
  return engine.call("insights.seasonal", {
    as_of: asOf,
    entries,
    thresholds,
    history_from: historyFrom,
  });
}

export interface ConsolidationOffer {
  apr_bps: number;
  fee_bps: number;
  promo_months: number;
  promo_apr_bps: number;
}

export interface Consolidation {
  today: { stalled: boolean; months: number | null; interest_cents: number | null };
  consolidated: {
    stalled: boolean;
    months: number | null;
    interest_cents: number | null;
    fee_cents: number;
    cost_cents: number | null;
    balance_after_promo_cents: number | null;
  };
  saves_cents: number | null;
}

export async function consolidation(
  debts: DebtInput[],
  offer: ConsolidationOffer,
  paymentCents: number,
  asOf: string,
): Promise<Consolidation> {
  return engine.call<Consolidation>("bills.consolidation", {
    debts,
    offer,
    payment_cents: paymentCents,
    as_of: asOf,
  });
}

/** Chunk 3.5: a card's balance ÷ limit (statement balance, else current), in bps. */
export interface Utilization {
  utilization_bps: number | null;
  balance_cents: number | null;
}

export async function cardUtilization(
  statementBalanceCents: number | null,
  currentBalanceCents: number | null,
  limitCents: number | null,
): Promise<Utilization> {
  return engine.call<Utilization>("credit.utilization_bps", {
    statement_balance_cents: statementBalanceCents,
    current_balance_cents: currentBalanceCents,
    limit_cents: limitCents,
  });
}

/** Whether a card's last payment cleared its statement (`credit.carried`). */
export interface CarriedResult {
  status: "paid_in_full" | "carried" | "unknown";
  carried_cents: number | null;
  last_payment_date: string | null;
  statement_date: string | null;
}

export async function cardCarried(
  asOf: string,
  statementDate: string | null,
  owedCents: number,
  entries: Array<{ date: string; direction: "in" | "out"; amount_cents: number }>,
): Promise<CarriedResult> {
  return engine.call<CarriedResult>("credit.carried", {
    as_of: asOf,
    statement_date: statementDate,
    owed_cents: owedCents,
    entries,
  });
}

/** How much of each payment into a card paid its old debt (`credit.old_debt`). */
export interface OldDebtResult {
  start_owed_cents: number;
  left_cents: number;
  payments: Array<{ id: string; cents: number }>;
}

export async function cardOldDebt(
  asOf: string,
  owedCents: number,
  entries: Array<{
    id: string;
    date: string;
    direction: "in" | "out";
    amount_cents: number;
    payment: boolean;
  }>,
): Promise<OldDebtResult> {
  return engine.call<OldDebtResult>("credit.old_debt", {
    as_of: asOf,
    owed_cents: owedCents,
    entries,
  });
}

/** One month's interest if a card's statement balance is carried (`credit.month_interest`). */
export async function monthInterest(
  balanceCents: number | null,
  aprBps: number | null,
): Promise<{ interest_cents: number | null }> {
  return engine.call<{ interest_cents: number | null }>("credit.month_interest", {
    balance_cents: balanceCents,
    apr_bps: aprBps,
  });
}

/** Chunk 3.5: what is left of the statement and how it splits across paydays before the due date. */
export interface PayInFull {
  status: "plan" | "paid" | "no_balance" | "no_due_date" | "past_due" | "no_payday";
  remaining_cents: number;
  paid_cents: number;
  due_date: string | null;
  days_left: number | null;
  payments: Array<{ date: string; amount_cents: number }>;
}

export async function payInFull(input: {
  asOf: string;
  statementBalanceCents: number;
  statementDate: string | null;
  lastPaymentCents: number | null;
  lastPaymentDate: string | null;
  dueDate: string | null;
  paydays: string[];
}): Promise<PayInFull> {
  return engine.call<PayInFull>("credit.pay_in_full", {
    as_of: input.asOf,
    statement_balance_cents: input.statementBalanceCents,
    statement_date: input.statementDate,
    last_payment_cents: input.lastPaymentCents,
    last_payment_date: input.lastPaymentDate,
    due_date: input.dueDate,
    paydays: input.paydays,
  });
}

/** credit.card_trend (October 28, 2026): one card's spent against paid per whole month. */
export interface CardMonth {
  month: string; // YYYY-MM
  spent_cents: number;
  paid_cents: number;
  net_cents: number;
}

export interface CardTrend {
  months: CardMonth[];
  last_month: CardMonth | null;
  trend: "growing" | "shrinking" | "steady" | null;
}

export async function cardTrend(
  entries: Array<{ date: string; direction: "in" | "out"; amount_cents: number }>,
  asOf: string,
  months: number,
): Promise<CardTrend> {
  return engine.call<CardTrend>("credit.card_trend", { entries, as_of: asOf, months });
}

/** credit.habits (October 28, 2026): on-time payments, the limit used and paying in full. */
export interface CreditHabits {
  status: "steady" | "building" | "missed" | null;
  checked: number;
  unknown: number;
  on_time: number;
  on_time_streak: number;
  missed: string[];
  latest_due_date: string | null;
  next_due_date: string | null;
  paid_in_full_streak: number | null;
  /** Due dates whose amount owed was walked back from a later balance (November 29, 2026). */
  estimated: number;
  utilization_bps: number | null;
  under_guide: boolean | null;
  /** Every due date in the window, in date order (the dot strip; October 29, 2026). */
  dues: Array<{ due_date: string; result: "on_time" | "missed" | "unknown" }>;
}

export async function creditHabits(input: {
  dueDates: string[];
  dueDay: number | null;
  payments: Array<{ date: string; cents: number }>;
  minimumCents: number | null;
  statements: Array<{
    due_date: string;
    balance_cents: number | null;
    minimum_cents: number | null;
  }>;
  statementBalanceCents: number | null;
  currentBalanceCents: number | null;
  limitCents: number | null;
  asOf: string;
  months: number;
  guideBps: number;
  /** The card's first entry: due dates before it are not checked. */
  since: string | null;
  /** The card's balances and entries: what was owed on each due date (unknown: not checked). */
  balanceHistory: {
    anchors: Array<{ as_of: string; balance_cents: number }>;
    entries: Array<{ date: string; direction: "in" | "out"; amount_cents: number }>;
  } | null;
  /** The last day the card's data reaches: due dates after it are unknown, never missed. */
  until: string | null;
}): Promise<CreditHabits> {
  return engine.call<CreditHabits>("credit.habits", {
    due_dates: input.dueDates,
    due_day: input.dueDay,
    payments: input.payments,
    minimum_cents: input.minimumCents,
    statements: input.statements,
    statement_balance_cents: input.statementBalanceCents,
    current_balance_cents: input.currentBalanceCents,
    limit_cents: input.limitCents,
    as_of: input.asOf,
    months: input.months,
    guide_bps: input.guideBps,
    since: input.since,
    balance_history: input.balanceHistory,
    until: input.until,
  });
}

// ---- Split bills (chunk S.1 rules; spec "Split bills") ----

export type SplitMethod = "equal" | "exact" | "percent" | "shares";
export type SplitRepeat = "weekly" | "monthly" | "yearly";

export interface SplitPart {
  person: string;
  cents: number;
}

/** One bill's parts: whole cents, the leftover to `leftoverTo`; exact must add up. */
export async function splitShare(
  amountCents: number,
  method: SplitMethod,
  people: string[],
  leftoverTo: string,
  values: Record<string, number> | null = null,
): Promise<{ parts: SplitPart[]; total_cents: number }> {
  return engine.call("splits.share", {
    amount_cents: amountCents,
    method,
    people,
    leftover_to: leftoverTo,
    values,
  });
}

/** A bill split by item (chunk S.8): tax, tip and fees follow each person's items. */
export async function splitItemize(
  items: Array<{ cents: number; people: string[] }>,
  extrasCents: number,
  leftoverTo: string,
): Promise<{ parts: SplitPart[]; items_cents: number; extras_cents: number; total_cents: number }> {
  return engine.call("splits.itemize", {
    items,
    extras_cents: extrasCents,
    leftover_to: leftoverTo,
  });
}

export interface SplitBillFacts {
  id: string;
  amount_cents: number;
  paid_by: string;
  parts: SplitPart[];
  disputed: boolean;
}

/** Each person's balance (positive: owed to them); a disputed bill is on hold for everyone. */
export async function splitBalances(
  people: string[],
  bills: SplitBillFacts[],
  settlements: Array<{ from: string; to: string; cents: number }>,
): Promise<{ balances: SplitPart[]; on_hold: string[] }> {
  return engine.call("splits.balances", { people, bills, settlements });
}

/** The fewest payments that settle everyone. */
export async function splitSimplify(
  balances: SplitPart[],
): Promise<{ payments: Array<{ from: string; to: string; cents: number }> }> {
  return engine.call("splits.simplify", { balances });
}

/** A repeating bill's due dates from its start through today. */
export async function splitRepeatDates(
  start: string,
  every: SplitRepeat,
  asOf: string,
): Promise<string[]> {
  return (
    await engine.call<{ dates: string[] }>("splits.repeat_dates", { start, every, as_of: asOf })
  ).dates;
}

// --- streaks, Your path and milestones (November 19, 2026; invariant 94) ---------------------

export type WeekState = "kept" | "rest" | "paused" | "skipped" | "open" | "missed" | "before";

export interface WeeklyStreak {
  current: number;
  best: number;
  kept_weeks: number;
  this_week: WeekState;
  last_week: WeekState | null;
  /** The run a rest week would keep, when last week was missed. */
  held: number;
  can_rest: boolean;
  rest_left: number;
  rests_renew: string;
  weeks: Array<{ start: string; state: WeekState }>;
}

export interface StreakPause {
  start: string;
  end: string | null;
}

export async function streakWeekly(input: {
  asOf: string;
  since: string | null;
  met: string[];
  restQuota: number;
  shown: number;
  rests?: string[];
  pauses?: StreakPause[];
  skips?: string[];
  historyMonths?: number;
}): Promise<WeeklyStreak> {
  return engine.call<WeeklyStreak>("streaks.weekly", {
    as_of: input.asOf,
    since: input.since,
    met: input.met,
    rest_quota: input.restQuota,
    shown: input.shown,
    rests: input.rests ?? [],
    pauses: input.pauses ?? [],
    skips: input.skips ?? [],
    history_months: input.historyMonths ?? null,
  });
}

export interface WeekMarks {
  met: string[];
  skips: string[];
}

export async function streakUnderPlan(
  asOf: string,
  since: string | null,
  plans: Array<{ month: string; planned_cents: number }>,
  entries: Array<{ date: string; direction: "in" | "out"; amount_cents: number }>,
): Promise<WeekMarks> {
  return engine.call<WeekMarks>("streaks.under_plan", { as_of: asOf, since, plans, entries });
}

export async function streakSorted(
  asOf: string,
  since: string | null,
  entries: Array<{ date: string; sorted: boolean }>,
): Promise<WeekMarks> {
  return engine.call<WeekMarks>("streaks.sorted", { as_of: asOf, since, entries });
}

export type DueResult = "on_time" | "missed" | "unknown";

export interface OnTimeRun {
  current: number;
  best: number;
  checked: number;
  last_missed: string | null;
  shown: Array<{ due_date: string; result: DueResult }>;
}

export async function streakOnTime(
  dues: Array<{ due_date: string; result: DueResult }>,
  shown: number,
): Promise<OnTimeRun> {
  return engine.call<OnTimeRun>("streaks.on_time", { dues, shown });
}

export type PathStepId =
  | "setup"
  | "cushion"
  | "starter"
  | "paid_in_full"
  | "debts"
  | "three_months"
  | "later";

export interface PathFacts {
  pay_set: boolean;
  budget_set: boolean;
  balance_set: boolean;
  cushion_cents: number | null;
  balance_cents: number | null;
  emergency_saved_cents: number;
  has_cards: boolean;
  paid_in_full_months: number | null;
  debts_cents: number;
  runway_tenths: number | null;
  later_cents: number;
}

export interface PathStep {
  id: PathStepId;
  state: "done" | "current" | "next" | "skipped";
  reached_on: string | null;
  met_now: boolean;
  clear: boolean;
  have: number | null;
  need: number;
}

export interface PathResult {
  steps: PathStep[];
  done: number;
  total: number;
  current: PathStepId | null;
  newly_reached: PathStepId[];
}

export async function yourPath(input: {
  asOf: string;
  facts: PathFacts;
  thresholds: Record<string, number>;
  reached: Record<string, string>;
  order: string[];
  skipped: string[];
}): Promise<PathResult> {
  return engine.call<PathResult>("streaks.path", {
    as_of: input.asOf,
    facts: input.facts,
    thresholds: input.thresholds,
    reached: input.reached,
    order: input.order,
    skipped: input.skipped,
  });
}

export interface MilestoneFacts {
  jars: number;
  emergency_saved_cents: number;
  best_set_aside: number;
  last_month_kept_cents: number;
  best_on_time: number;
  entries: number;
  to_sort: number;
  challenges_reached: number;
  has_cards: boolean;
  paid_in_full_months: number | null;
  debts_listed: boolean;
  debts_cents: number;
  runway_tenths: number | null;
  jars_saved_cents: number;
}

export interface Milestone {
  id: string;
  reached_on: string | null;
  have: number | null;
  need: number;
}

export interface MilestonesResult {
  milestones: Milestone[];
  reached: number;
  newly_reached: string[];
}

export async function milestonesOf(input: {
  asOf: string;
  facts: MilestoneFacts;
  thresholds: Record<string, number | number[]>;
  reached: Record<string, string>;
}): Promise<MilestonesResult> {
  return engine.call<MilestonesResult>("streaks.milestones", {
    as_of: input.asOf,
    facts: input.facts,
    thresholds: input.thresholds,
    reached: input.reached,
  });
}

/** One employer's paychecks from the bank's own deposits (`paycheck.summary`, December 7, 2026). */
export interface PaycheckRow {
  date: string;
  amount_cents: number;
}

export interface PaycheckSummary {
  count: number;
  latest: PaycheckRow | null;
  usual_cents: number | null;
  change_cents: number | null;
  changed: "up" | "down" | null;
  missed: boolean;
  days_late: number | null;
  recent: PaycheckRow[];
}

export interface PaycheckConfig {
  change_cents: number;
  change_bps: number;
  late_days: number;
  usual_count: number;
  recent_count: number;
}

export async function paycheckSummary(
  asOf: string,
  paychecks: PaycheckRow[],
  nextDate: string | null,
  config: PaycheckConfig,
): Promise<PaycheckSummary> {
  return engine.call<PaycheckSummary>("paycheck.summary", {
    as_of: asOf,
    paychecks,
    next_date: nextDate,
    config,
  });
}

/** A pay stub worked out (`paycheck.stub`): take-home and each group's share of gross. */
export interface StubResult {
  gross_cents: number;
  deducted_cents: number;
  net_cents: number;
  groups: Array<{
    group: "take_home" | "taxes" | "retirement" | "health" | "other";
    cents: number;
    bps: number | null;
  }>;
}

export async function paycheckStub(
  grossCents: number,
  lines: Array<{ label: string; group: string; cents: number }>,
): Promise<StubResult> {
  return engine.call<StubResult>("paycheck.stub", { gross_cents: grossCents, lines });
}

/** Two stubs of one employer compared (`paycheck.compare`): what moved, biggest first. */
interface StubMove {
  label: string;
  group: "taxes" | "retirement" | "health" | "other";
  before_cents: number;
  after_cents: number;
  change_cents: number;
}

export interface StubCompareResult {
  gross_change_cents: number;
  moved: StubMove[];
  top: StubMove | null;
  yearly_cents: number | null;
}

export async function paycheckCompare(
  before: { gross_cents: number; lines: Array<{ label: string; group: string; cents: number }> },
  after: { gross_cents: number; lines: Array<{ label: string; group: string; cents: number }> },
  interval: "weekly" | "biweekly" | "semimonthly" | "monthly",
): Promise<StubCompareResult> {
  return engine.call<StubCompareResult>("paycheck.compare", {
    before_gross_cents: before.gross_cents,
    before_lines: before.lines,
    after_gross_cents: after.gross_cents,
    after_lines: after.lines,
    interval,
  });
}

/** The year so far and what's worth knowing (`paycheck.year`, Paycheck P.4). */
export interface PaycheckYear {
  year: number;
  count: number;
  take_home_cents: number;
  from_stub: {
    pay_date: string;
    gross_cents: number;
    net_cents: number;
    groups: StubResult["groups"];
  } | null;
  extra: { month: string; paydays: number } | null;
  raise: { since: string; change_cents: number } | null;
}

export async function paycheckYear(
  asOf: string,
  paychecks: PaycheckRow[],
  stub: {
    pay_date: string;
    ytd_gross_cents?: number | null;
    ytd_net_cents?: number | null;
    lines: Array<{ group: string; ytd_cents?: number | null }>;
  } | null,
  interval: "weekly" | "biweekly" | "semimonthly" | "monthly",
  nextPayday: string | null,
  config: PaycheckConfig,
): Promise<PaycheckYear> {
  return engine.call<PaycheckYear>("paycheck.year", {
    as_of: asOf,
    paychecks,
    stub: stub
      ? {
          pay_date: stub.pay_date,
          ytd_gross_cents: stub.ytd_gross_cents ?? null,
          ytd_net_cents: stub.ytd_net_cents ?? null,
          lines: stub.lines.map((l) => ({ group: l.group, ytd_cents: l.ytd_cents ?? null })),
        }
      : null,
    interval,
    next_payday: nextPayday,
    config,
  });
}

/** Store orders against the bank (`orders.*`, December 8, 2026; docs/spec.md "Store orders"). */
export interface OrdersConfig {
  match_days: number;
  refund_days: number;
  repeat_min: number;
  repeat_days: number;
  price_rise_bps: number;
}

export interface OrdersByCategory {
  orders: number;
  total_cents: number;
  categories: Array<{ category_id: string; cents: number }>;
  unsorted_cents: number;
}

export async function ordersByCategory(
  orders: Array<{
    total_cents: number;
    items: Array<{ cents: number | null; category_id: string | null }>;
  }>,
): Promise<OrdersByCategory> {
  return engine.call<OrdersByCategory>("orders.by_category", { orders });
}

export interface OrderCharge {
  id: string;
  date: string;
  account_id: string;
  amount_cents: number;
}

export async function ordersNoOrder(
  orders: Array<{ id: string; ordered_on: string; total_cents: number; charge_id: string | null }>,
  charges: OrderCharge[],
  readThrough: string,
  config: OrdersConfig,
): Promise<{ checked: number; unexplained: string[] }> {
  return engine.call("orders.no_order", { orders, charges, read_through: readThrough, config });
}

export interface RefundWatch {
  settled: Array<{ order_id: string; refund_id: string }>;
  waiting: Array<{ order_id: string; days: number }>;
}

export async function ordersRefundWatch(
  asOf: string,
  orders: Array<{
    id: string;
    ordered_on: string;
    total_cents: number;
    account_id: string;
    return_status: "started" | "refunded";
    return_seen_on: string;
  }>,
  refunds: OrderCharge[],
  config: OrdersConfig,
): Promise<RefundWatch> {
  return engine.call<RefundWatch>("orders.refund_watch", { as_of: asOf, orders, refunds, config });
}

export interface RepeatBuy {
  name: string;
  count: number;
  spent_cents: number;
  priced: number;
  first_cents: number | null;
  last_cents: number | null;
  last_on: string;
  rise_bps: number | null;
  rose: boolean;
}

export async function ordersRepeats(
  asOf: string,
  items: Array<{ name: string; ordered_on: string; cents: number | null }>,
  config: OrdersConfig,
): Promise<{ repeats: RepeatBuy[] }> {
  return engine.call("orders.repeats", { as_of: asOf, items, config });
}

export interface OrderMonths {
  steps: Array<{ month: string; cents: number; count: number }>;
  this_month_cents: number;
  this_month_count: number;
  usual_cents: number | null;
  whole_months: number;
  same_days_cents: number | null;
  change_cents: number | null;
  covered_from: string | null;
}

/** Store orders by the month they were placed (`orders.months`, December 8, 2026). */
export async function ordersMonths(
  asOf: string,
  orders: Array<{ ordered_on: string; total_cents: number }>,
  months: number,
): Promise<OrderMonths> {
  return engine.call<OrderMonths>("orders.months", { as_of: asOf, orders, months });
}

// --- Your four, the one calculation (G.29; invariant 147) -------------------------------------

type FourPartKey = "fixed" | "savings" | "investing" | "guilt" | "unsorted";
export type FourTone = "good" | "warn" | "bad" | "plain";

/** One counted entry as `four.view` reads it: the cashflow shape plus where its money sits. */
export interface FourEntry {
  id: string;
  date: string;
  /** The day it counts on, only when the person moved it (`count_on` / `count_month`): pay. */
  count_date?: string;
  amount_cents: number;
  direction: "in" | "out";
  is_transfer: boolean;
  category_id: string | null;
  category_kind: "expense" | "income" | null;
  account_type: string | null;
}

export interface FourViewInput {
  start: string;
  end: string;
  totals: Pick<
    MonthTotals,
    "in_cents" | "out_cents" | "saved_cents" | "kept_cents" | "by_category"
  >;
  /** Each category with its part; any category not listed is Not sorted. */
  categories: Array<{ id: string; part: FourPartKey }>;
  targets: Record<Exclude<FourPartKey, "unsorted">, { low: number; high: number }>;
  entries: FourEntry[] | null;
  pay_rows: Array<{ date: string; amount_cents: number }>;
  jar_cents: number;
  periods: Array<{ start: string; end: string; in_cents: number; out_cents: number }> | null;
}

export interface FourMismatch {
  what: string;
  parent: number;
  children: number;
}

interface FourCategoryLine {
  id: string | null;
  cents: number;
  entry_cents: number | null;
  entry_ids: string[];
}

interface FourPartLine {
  id: FourPartKey;
  cents: number;
  share_bps: number | null;
  /** The share as the person reads it, in tenths of a percent (553 = "55.3%"). */
  share_tenths: number | null;
  tone: FourTone;
  categories: FourCategoryLine[];
}

export interface FourViewResult {
  start: string;
  end: string;
  in_cents: number;
  income_cents: number;
  unsorted_in_cents: number;
  unsorted_in_ids: string[];
  out_cents: number;
  left_cents: number;
  saved_cents: number;
  kept_cents: number;
  refund_cents: number;
  moved_to_savings_cents: number;
  jar_cents: number;
  fun_left_cents: number | null;
  parts: FourPartLine[];
  periods: FourViewInput["periods"];
  mismatches: FourMismatch[];
}

/** What `four.reconcile` adds up. */
export interface FourReconcileView {
  in_cents: number;
  income_cents: number;
  unsorted_in_cents: number;
  out_cents: number;
  left_cents: number;
  saved_cents: number;
  kept_cents: number;
  parts: Array<{
    id: FourPartKey;
    cents: number;
    categories: Array<{ id: string | null; cents: number; entry_cents: number | null }>;
  }>;
  periods: Array<{ in_cents: number; out_cents: number }> | null;
}

/**
 * The engine's own answer on this thread, for the one calculation only: a grouping over totals
 * and entries the screen already holds, read in the same render by Home, Where it went and the
 * money flows. Same registry and code as the worker (`answer`), its `rules_version` stamped like
 * any other answer; a rule error throws `EngineError`.
 */
function callNow<T extends Result>(rule: string, input: Json): T {
  const response = answer({ id: 0, rule, input });
  engine.rulesVersion = response.rules_version;
  if (!response.ok) throw new EngineError(response.error);
  return response.result as T;
}

/** four.view: a period → money in → four parts + Not sorted → categories → entries. */
export function fourView(input: FourViewInput): FourViewResult {
  return callNow<FourViewResult>("four.view", input as unknown as Json);
}

/** four.reconcile: every parent that isn't the sum of its children, to the cent. */
export function fourReconcile(view: FourReconcileView): FourMismatch[] {
  return callNow<{ mismatches: FourMismatch[] }>("four.reconcile", {
    view: view as unknown as Json,
  }).mismatches;
}

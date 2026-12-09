import { useLiveQuery } from "dexie-react-hooks";
import { useEffect, useMemo, useState } from "react";
import { useDb } from "../../data/DbProvider.tsx";
import {
  type Goal,
  type GoalEvent,
  ignoreClosed,
  type PaySettings,
  type StackdDb,
} from "../../data/db.ts";
import {
  engine,
  type GoalProgress,
  goalProgress,
  growGoalPace,
  growGoalPlan,
  type PaceBand,
  type PaceStatus,
  type PaySchedule,
  paceStatus,
  periodsUntil,
} from "../../engine/bridge.ts";
import { compareText } from "../../lib/order.ts";
import { payScheduleOf } from "../budget/payDays.ts";
import { periodSpend, progressRuleInput, syncReachedStatus } from "./useGoals.ts";

/**
 * Your goals (December 9, 2026; spec "Your goals"): Ahead / On track / Behind for every goal on
 * its own plan, through `goals.pace_status`. A grows jar keeps its own pace (`growth.goal_pace`).
 */

/** How wide "on track" is, kept in `settings` (synced like other settings). */
export const PACE_BAND_SETTING = "goals.pace_band";
export const SUGGESTED_BAND: PaceBand = { kind: "period" };

/** A saved band, or the suggested one when it holds anything else (junk heals, never throws). */
export function readBand(raw: unknown): PaceBand {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return SUGGESTED_BAND;
  const r = raw as Record<string, unknown>;
  if (r.kind === "period" || r.kind === "two_periods") return { kind: r.kind };
  if (
    r.kind === "cents" &&
    typeof r.cents === "number" &&
    Number.isSafeInteger(r.cents) &&
    r.cents > 0
  )
    return { kind: "cents", cents: r.cents };
  return SUGGESTED_BAND;
}

export async function saveBand(db: StackdDb, band: PaceBand): Promise<void> {
  await db.settings.put({
    key: PACE_BAND_SETTING,
    value: band,
    updated_at: new Date().toISOString(),
  });
}

export function usePaceBand(): PaceBand | undefined {
  const { db } = useDb();
  return useLiveQuery(
    async () => readBand((await db.settings.get(PACE_BAND_SETTING))?.value),
    [db],
  );
}

export interface GoalScore {
  goal: Goal;
  progress: GoalProgress | null;
  /** null when the numbers can't be worked out (too large); the row says so. */
  pace: PaceStatus | null;
}

/** The goals a restart applies to: a dated or planned save, payoff or habit still under way. */
export function canStartOver(goal: Goal, pace: PaceStatus | null, today: string): boolean {
  if (goal.kind === "spend_less" || goal.is_ongoing || goal.grow || goal.group_id) return false;
  if (goal.paused_at || compareText(goal.start_date, today) > 0) return false;
  return (
    pace !== null &&
    (pace.status === "behind" || pace.status === "on_track" || pace.status === "ahead")
  );
}

/** Start over from today: the pace counts from today; history and money so far stay. */
export async function startOver(db: StackdDb, goal: Goal, today: string): Promise<string | null> {
  const before = goal.restarted_at ?? null;
  await db.goals.update(goal.id, { restarted_at: today, updated_at: new Date().toISOString() });
  return before;
}

export async function undoStartOver(db: StackdDb, goalId: string, before: string | null) {
  await db.goals.update(goalId, { restarted_at: before, updated_at: new Date().toISOString() });
}

interface Inputs {
  events: GoalEvent[];
  spend: Map<string, number>;
  pay: PaySettings | null;
  band: PaceBand;
}

async function scoreOne(
  goal: Goal,
  events: GoalEvent[],
  spend: number,
  schedule: PaySchedule | null,
  band: PaceBand,
  asOf: string,
): Promise<{ progress: GoalProgress | null; pace: PaceStatus | null }> {
  let progress: GoalProgress | null = null;
  if (!goal.is_ongoing)
    progress = await goalProgress(...progressRuleInput(goal, events, spend), asOf);
  const current = progress?.current ?? 0;
  // A grows jar's pace is its own (deposits against the plan priced on its day).
  if (goal.grow && goal.end_date && progress && progress.status === "active" && !goal.paused_at) {
    const start = await growGoalPlan({
      today_cost_cents: goal.grow.today_cents,
      cost_rise_bps: goal.grow.cost_rise_bps,
      return_bps: goal.grow.return_bps,
      target_date: goal.end_date,
      priced_on: goal.grow.priced_on,
      saved_cents: 0,
      as_of: goal.grow.priced_on,
    });
    const g = await growGoalPace({
      plan_monthly_cents: start.monthly_needed_cents,
      deposited_cents: current,
      start_date: goal.grow.priced_on,
      as_of: asOf,
    });
    return {
      progress,
      pace: {
        status: g.status,
        expected: g.expected_cents,
        actual: current,
        gap: current - g.expected_cents,
        band: start.monthly_needed_cents,
        finish_date: goal.end_date,
      },
    };
  }
  const restarted = goal.restarted_at ?? null;
  let base: number | null = null;
  if (restarted && progress) {
    const before = events.filter((e) => compareText(e.date, restarted) < 0);
    base = Math.max(
      0,
      (await goalProgress(...progressRuleInput(goal, before, spend), asOf)).current,
    );
  }
  const planned = !goal.end_date && goal.cadence && goal.per_period_cents && !goal.is_ongoing;
  let elapsed: number | null = null;
  if (planned && goal.cadence && (goal.cadence !== "payday" || schedule))
    elapsed = await periodsUntil(restarted ?? goal.start_date, asOf, goal.cadence, schedule);
  const pace = await paceStatus(
    {
      kind: goal.kind,
      target: goal.is_ongoing ? null : (progress?.target ?? null),
      current,
      start_date: goal.start_date,
      end_date: goal.end_date,
      per_period: goal.cadence && !goal.is_ongoing ? (goal.per_period_cents ?? null) : null,
      periods_elapsed: elapsed,
      baseline_cents: goal.kind === "spend_less" ? (goal.baseline_cents ?? 0) : null,
      restarted_at: restarted && base !== null ? restarted : null,
      restart_base: restarted && base !== null ? base : null,
      paused: !!goal.paused_at,
    },
    asOf,
    band,
  );
  return { progress, pace };
}

/**
 * Every goal's score, in the order given (the person's priority order from `useGoals`). Undefined
 * while loading. Rows that can't be worked out keep their place with a null pace.
 */
export function useGoalScores(given: Goal[] | undefined, asOf: string): GoalScore[] | undefined {
  const { db } = useDb();
  // Callers pass a fresh array each render; the goals only change when a row does (any field:
  // two edits can share one `updated_at` millisecond).
  const key = given ? JSON.stringify(given) : null;
  // biome-ignore lint/correctness/useExhaustiveDependencies: `key` stands for the rows
  const goals = useMemo(() => given, [key]);
  const inputs = useLiveQuery<Inputs | undefined>(async () => {
    if (!goals) return undefined;
    const list = goals.map((g) => g.id);
    const events = list.length ? await db.goal_events.where("goal_id").anyOf(list).toArray() : [];
    const spend = new Map<string, number>();
    for (const g of goals)
      if (g.kind === "spend_less") spend.set(g.id, await periodSpend(db, g, asOf));
    const pay = ((await db.settings.get("pay"))?.value as PaySettings | undefined) ?? null;
    const band = readBand((await db.settings.get(PACE_BAND_SETTING))?.value);
    return { events, spend, pay, band };
  }, [db, goals, asOf]);
  const [scores, setScores] = useState<GoalScore[] | undefined>(undefined);
  useEffect(() => {
    if (!goals || !inputs) return;
    let alive = true;
    void (async () => {
      const schedule = payScheduleOf(inputs.pay);
      const out: GoalScore[] = [];
      for (const goal of goals) {
        const events = inputs.events.filter((e) => e.goal_id === goal.id);
        try {
          const r = await scoreOne(
            goal,
            events,
            inputs.spend.get(goal.id) ?? 0,
            schedule,
            inputs.band,
            asOf,
          );
          if (r.progress) await syncReachedStatus(db, goal, r.progress);
          out.push({ goal, ...r });
        } catch {
          out.push({ goal, progress: null, pace: null });
        }
      }
      if (!alive) return;
      setScores(out);
      await db.computed_results.put({
        id: `goal_scores:${asOf}`,
        kind: "goal_scores",
        as_of: asOf,
        rules_version: engine.rulesVersion ?? "unknown",
        payload: out.map((s) => ({ id: s.goal.id, pace: s.pace })),
        computed_at: new Date().toISOString(),
      });
    })().catch(ignoreClosed);
    return () => {
      alive = false;
    };
  }, [db, goals, inputs, asOf]);
  return goals && goals.length === 0 ? [] : scores;
}

/** The first goal behind its pace, in the person's order (Home's Jars card). */
export function firstBehind(scores: GoalScore[] | undefined): GoalScore | null {
  return scores?.find((s) => s.pace?.status === "behind") ?? null;
}

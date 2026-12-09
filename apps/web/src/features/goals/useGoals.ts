import { useLiveQuery } from "dexie-react-hooks";
import { useEffect, useState } from "react";
import { recordDeletion } from "../../data/backup/snapshot.ts";
import { useDb } from "../../data/DbProvider.tsx";
import {
  entriesBetween,
  type Goal,
  type GoalEvent,
  type GoalTemplate,
  ignoreClosed,
  newId,
  type StackdDb,
} from "../../data/db.ts";
import { enqueueGroupProgress, flushServerQueue } from "../../data/serverQueue.ts";
import {
  engine,
  type GoalEventInput,
  type GoalProgress,
  type GoalRuleInput,
  goalMilestones,
  goalProgress,
  monthBounds,
} from "../../engine/bridge.ts";
import { compareText } from "../../lib/order.ts";
import { challengeOpen } from "./challengeWindow.ts";

export async function createGoal(
  db: StackdDb,
  goal: Omit<Goal, "id" | "created_at" | "updated_at" | "status">,
  now: Date = new Date(),
): Promise<Goal> {
  const stamp = now.toISOString();
  const row: Goal = {
    ...goal,
    id: newId(),
    status: "active",
    created_at: stamp,
    updated_at: stamp,
  };
  await db.goals.add(row);
  return row;
}

export async function addGoalEvent(
  db: StackdDb,
  goalId: string,
  type: GoalEvent["type"],
  date: string,
  amountCents: number | null,
  now: Date = new Date(),
  memberId: string | null = null,
): Promise<GoalEvent> {
  // Invariant 71: a challenge's jar takes money and check-ins only from its first day through
  // its last, whichever path writes them.
  const goal = await db.goals.get(goalId);
  if (goal && !challengeOpen(goal, date)) throw new Error("challenge_closed");
  const row: GoalEvent = {
    id: newId(),
    goal_id: goalId,
    date,
    type,
    amount_cents: amountCents,
    member_id: memberId,
    created_at: now.toISOString(),
  };
  await db.goal_events.add(row);
  return row;
}

/**
 * Spend-less goals compare against this month's spend in their category (through the engine's
 * month view); a challenge's goal against its own period, its first day to its last, never the
 * month the device happens to open it in (invariant 71).
 */
export async function periodSpend(db: StackdDb, goal: Goal, asOf: string): Promise<number> {
  if (goal.kind !== "spend_less" || !goal.category_id) return 0;
  const bounds = challengePeriod(goal) ?? (await monthBounds(asOf));
  const rows = await entriesBetween(db, bounds.start, bounds.end);
  let spent = 0;
  for (const e of rows) {
    if (e.is_transfer || e.not_counted || e.category_id !== goal.category_id) continue;
    spent += e.direction === "out" ? e.amount_cents : -e.amount_cents;
  }
  return spent;
}

/** A challenge goal's own period (the group's first and last day); null for the person's own. */
function challengePeriod(goal: Goal): { start: string; end: string } | null {
  if (!goal.group_id || !goal.end_date) return null;
  return { start: goal.start_date, end: goal.end_date };
}

/** The events that count: for a challenge, only those inside its own period. */
function countedEvents(goal: Goal, events: GoalEvent[]): GoalEvent[] {
  const period = challengePeriod(goal);
  if (!period) return events;
  return events.filter(
    (e) => compareText(e.date, period.start) >= 0 && compareText(e.date, period.end) <= 0,
  );
}

/** What `goals.progress` takes for a goal: its fields, its counted events in order, its spend. */
export function progressRuleInput(
  goal: Goal,
  events: GoalEvent[],
  spend: number,
): [GoalRuleInput, GoalEventInput[]] {
  return [
    {
      kind: goal.kind,
      target_cents: goal.target_cents,
      target_days: goal.target_days,
      start_date: goal.start_date,
      end_date: goal.end_date,
      baseline_cents: goal.baseline_cents,
      period_spend_cents: spend,
    },
    [...countedEvents(goal, events)]
      .sort((a, b) => compareText(a.date, b.date) || compareText(a.created_at, b.created_at))
      .map((e) =>
        e.type === "checkin"
          ? { type: e.type, date: e.date }
          : { type: e.type, date: e.date, amount_cents: e.amount_cents },
      ),
  ];
}

/**
 * A reached goal stops counting toward the plan's cap (owner decision, October 18, 2026); it goes
 * back to active if it drops below its target again.
 */
export async function syncReachedStatus(db: StackdDb, goal: Goal, p: GoalProgress): Promise<void> {
  const reached = p.status === "reached";
  // Read the row as it is now: a goal archived (or flipped) since `goal` was read is left alone,
  // so a late answer never brings back a removed goal (December 9, 2026).
  await db.transaction("rw", db.goals, async () => {
    const now = await db.goals.get(goal.id);
    if (!now) return;
    if ((now.status === "active" && reached) || (now.status === "reached" && !reached))
      await db.goals.update(goal.id, {
        status: reached ? "reached" : "active",
        updated_at: new Date().toISOString(),
      });
  });
}

export interface GoalWithProgress {
  goal: Goal;
  events: GoalEvent[];
  progress: GoalProgress | null;
}

export function useGoalProgress(
  goal: Goal | null | undefined,
  asOf: string,
): GoalWithProgress | null {
  const { db } = useDb();
  const events = useLiveQuery<GoalEvent[]>(
    async () => (goal ? db.goal_events.where("goal_id").equals(goal.id).toArray() : []),
    [db, goal?.id],
  );
  const [progress, setProgress] = useState<GoalProgress | null>(null);
  const spend = useLiveQuery<number>(
    async () => (goal ? periodSpend(db, goal, asOf) : 0),
    [db, goal, asOf],
  );
  useEffect(() => {
    if (!goal || !events || spend === undefined) return;
    if (goal.is_ongoing) return; // no target: the streak card covers it (fast-follow 3)
    let alive = true;
    void (async () => {
      const p = await goalProgress(...progressRuleInput(goal, events, spend), asOf);
      if (!alive) return;
      setProgress(p);
      await syncReachedStatus(db, goal, p);
      // A challenge member appears on the board after their first deposit, never at 0% by default.
      // Habits and savings appear on the board after their first event; a dining diet as soon
      // as there is spending to measure. A percentage is never negative on the board.
      // Only while the challenge runs here (invariant 71): never before its first day, and
      // never after its last, so an ended challenge's final board stays as it finished.
      const counted = countedEvents(goal, events).length;
      if (
        goal.group_id &&
        challengeOpen(goal, asOf) &&
        (counted > 0 || (goal.kind === "spend_less" && spend > 0))
      )
        void postGroupProgress(db, goal.group_id, Math.max(0, p.progress_bps ?? 0)).catch(() => {});
      await db.computed_results.put({
        id: `goal_progress:${goal.id}:${asOf}`,
        kind: "goal_progress",
        as_of: asOf,
        rules_version: engine.rulesVersion ?? "unknown",
        payload: p,
        computed_at: new Date().toISOString(),
      });
    })().catch(ignoreClosed);
    return () => {
      alive = false;
    };
  }, [db, goal, events, asOf, spend]);
  if (!goal || !events) return null;
  return {
    goal,
    events: [...events].sort(
      (a, b) => compareText(b.date, a.date) || compareText(b.created_at, a.created_at),
    ),
    progress,
  };
}

const lastPosted = new Map<string, number>();

/** A challenge goal's percentage goes to the server (never the amount), once per change. */
async function postGroupProgress(db: StackdDb, groupId: string, progressBps: number) {
  if (lastPosted.get(groupId) === progressBps) return;
  lastPosted.set(groupId, progressBps);
  await enqueueGroupProgress(db, groupId, progressBps);
  await flushServerQueue(db);
}

export function useGoals(): Goal[] | undefined {
  const { db } = useDb();
  return useLiveQuery(
    async () =>
      (await db.goals.toArray())
        .filter((g) => g.status !== "archived")
        .sort(
          (a, b) =>
            (a.priority ?? Number.MAX_SAFE_INTEGER) - (b.priority ?? Number.MAX_SAFE_INTEGER) ||
            compareText(a.created_at, b.created_at) ||
            compareText(a.id, b.id),
        ),
    [db],
  );
}

// fast-follow 3: custom-goal extras

/** Jar split: money leaves one jar and lands in another, as two events with one stamp. */
export async function moveMoney(
  db: StackdDb,
  fromId: string,
  toId: string,
  cents: number,
  date: string,
  memberId: string | null = null,
  now: Date = new Date(),
): Promise<void> {
  if (cents <= 0 || fromId === toId) throw new Error("invalid_move");
  await db.transaction("rw", [db.goal_events, db.goals], async () => {
    await addGoalEvent(db, fromId, "withdrawal", date, cents, now, memberId);
    await addGoalEvent(db, toId, "deposit", date, cents, now, memberId);
  });
}

/**
 * New money put into jars: deposits, minus the deposit half of each Move money (a withdrawal
 * from one jar written with it), since moving between jars sets nothing new aside.
 */
export function newMoneyIn(events: GoalEvent[]): GoalEvent[] {
  const moves = new Set(
    events
      .filter((e) => e.type === "withdrawal")
      .map((e) => `${e.created_at}|${e.date}|${e.amount_cents}`),
  );
  return events.filter((e) => {
    if (e.type !== "deposit") return false;
    const key = `${e.created_at}|${e.date}|${e.amount_cents}`;
    if (!moves.has(key)) return true;
    moves.delete(key); // one withdrawal pairs with one deposit
    return false;
  });
}

export async function setPaused(
  db: StackdDb,
  goal: Goal,
  paused: boolean,
  today: string,
): Promise<void> {
  const pauses = [...(goal.pauses ?? [])];
  if (paused) pauses.push({ start: today, end: null });
  else {
    for (let i = pauses.length - 1; i >= 0; i--) {
      const open = pauses[i];
      if (open && open.end === null) {
        pauses[i] = { ...open, end: today };
        break;
      }
    }
  }
  await db.goals.update(goal.id, {
    paused_at: paused ? today : null,
    pauses,
    updated_at: new Date().toISOString(),
  });
}

export async function setPriorities(db: StackdDb, orderedIds: string[]): Promise<void> {
  const stamp = new Date().toISOString();
  await db.transaction("rw", db.goals, async () => {
    for (const [i, id] of orderedIds.entries())
      await db.goals.update(id, { priority: i, updated_at: stamp });
  });
}

/** Milestone rows for a goal's checkpoints (created with the goal; stamped when reached). */
export async function ensureMilestones(
  db: StackdDb,
  goal: Goal,
  targets: Array<{ bps: number; target_cents: number }>,
): Promise<void> {
  await db.transaction("rw", [db.goal_milestones, db.tombstones], async () => {
    for (const t of targets) {
      const id = `${goal.id}:${t.bps}`;
      if (await db.goal_milestones.get(id)) continue;
      await db.goal_milestones.add({
        id,
        goal_id: goal.id,
        bps: t.bps,
        label: `${t.bps / 100}%`,
        target_cents: t.target_cents,
        reached_at: null,
        updated_at: new Date().toISOString(),
      });
      // Added back after a removal: the old removal must not travel and delete it elsewhere
      await db.tombstones.delete(["goal_milestones", id]);
    }
  });
}

/**
 * The person's own checkpoints for a jar, changed on the goal screen (owner, October 27, 2026).
 * Removed checkpoints go with a tombstone; added ones the jar has already passed are recorded as
 * reached today without a cheer, so changing milestones never sets off a celebration.
 */
export async function changeMilestones(
  db: StackdDb,
  goal: Goal,
  bps: number[],
  savedCents: number,
  today: string,
): Promise<void> {
  const old = goal.milestones_bps ?? [];
  const removed = old.filter((b) => !bps.includes(b)).map((b) => `${goal.id}:${b}`);
  const results =
    bps.length > 0 && goal.target_cents
      ? await goalMilestones(goal.target_cents, savedCents, bps)
      : [];
  await db.transaction("rw", [db.goals, db.goal_milestones, db.tombstones], async () => {
    await db.goals.update(goal.id, { milestones_bps: bps, updated_at: new Date().toISOString() });
    await db.goal_milestones.bulkDelete(removed);
    await recordDeletion(db, "goal_milestones", removed);
    await ensureMilestones(db, goal, results);
    for (const r of results) {
      if (!r.reached || old.includes(r.bps)) continue;
      await db.goal_milestones.update(`${goal.id}:${r.bps}`, {
        reached_at: today,
        updated_at: new Date().toISOString(),
      });
    }
  });
}

export async function stampMilestones(
  db: StackdDb,
  goal: Goal,
  results: Array<{ bps: number; target_cents: number; reached: boolean }>,
  today: string,
): Promise<string[]> {
  // Rows for every checkpoint (a goal may have arrived from another device), stamping the reached ones.
  await ensureMilestones(db, goal, results);
  const stamped: string[] = [];
  for (const r of results) {
    if (!r.reached) continue;
    const row = await db.goal_milestones.get(`${goal.id}:${r.bps}`);
    if (row && !row.reached_at) {
      await db.goal_milestones.update(row.id, {
        reached_at: today,
        updated_at: new Date().toISOString(),
      });
      stamped.push(row.id);
    }
  }
  return stamped;
}

export function templatePayload(goal: Goal, months: number | null): GoalTemplate["payload"] {
  return {
    kind: goal.kind,
    title: goal.title,
    target_cents: goal.target_cents,
    months,
    cadence: goal.cadence ?? null,
    per_period_cents: goal.per_period_cents ?? null,
    is_ongoing: goal.is_ongoing ?? false,
    why_text: goal.why_text ?? null,
    milestones_bps: goal.milestones_bps ?? [],
  };
}

export async function saveTemplate(
  db: StackdDb,
  name: string,
  payload: GoalTemplate["payload"],
  now: Date = new Date(),
): Promise<GoalTemplate> {
  const row: GoalTemplate = { id: newId(), name, payload, created_at: now.toISOString() };
  await db.goal_templates.add(row);
  return row;
}

export function useTemplates(): GoalTemplate[] | undefined {
  const { db } = useDb();
  return useLiveQuery(() => db.goal_templates.orderBy("created_at").toArray(), [db]);
}

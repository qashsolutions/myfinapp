/**
 * The device's alert schedule (docs/spec.md "Notifications" → Delivery): computed here from
 * the device's own data through the `alerts.schedule` rule, then registered with the server
 * as dates, types and dedupe keys only. Amounts and merchants never leave.
 */

import {
  type AlertInputs,
  alertsSchedule,
  alertsTag,
  type BudgetPaceLine,
  type BudgetSummary,
  budgetPace,
  cardTrend,
  goalProgress,
  monthBounds,
  type Projection,
  payInFull,
  type Upcoming,
} from "../engine/bridge.ts";
import {
  ALERT_OFF_SETTING,
  alertLevels,
  alertLines,
  readAlertOff,
} from "../features/budget/pace.ts";
import { rolloverCarry } from "../features/budget/rollover.ts";
import { loadWatches, watchLineId, watchSpent } from "../features/watch/watches.ts";
import { compareText } from "../lib/order.ts";
import { backgroundApi, failureOf, type NotificationSettingsOut } from "./api.ts";
import type { Goal, StackdDb } from "./db.ts";

export const LAST_HASH_KEY = "alerts.last_hash";
export const NOTIFIED_MILESTONES_KEY = "alerts.notified_milestones";
/** A random value kept on the device (synced in backups) that budget alert tags are made with,
 * so the server can't work a category back from its tag. */
export const TAG_SALT_KEY = "alerts.tag_salt";

export interface ScheduleSources {
  nowLocal: string; // "YYYY-MM-DDTHH:MM" in the user's zone
  asOf: string;
  upcoming: Upcoming | null;
  projection: Projection | null;
  challenges: Array<{ group_id: string; end_date: string }>;
  goals: Goal[];
  milestonesReached: Array<{ goal_id: string; key: string }>;
  /** This month's budget summary (Budget's own reading), for the budget alert. */
  budget?: BudgetSummary | null;
  prefs: NotificationSettingsOut["prefs"];
}

/** Local wall-clock "YYYY-MM-DDTHH:MM" for a Date in the browser's zone. */
export function localStamp(now: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}T${p(now.getHours())}:${p(now.getMinutes())}`;
}

/** The UTC instant for a local wall-clock stamp, in the browser's zone. */
export function localToUtc(local: string): string {
  const [date, time] = local.split("T") as [string, string];
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  const [h, mi] = time.split(":").map(Number) as [number, number];
  return new Date(y, m - 1, d, h, mi).toISOString();
}

/**
 * Chunk 3.5: a linked card with a statement balance still to pay joins the schedule as an
 * upcoming bill on its due date, so the Upcoming expense alert (and its lead days, quiet hours
 * and limits) covers it. Only the date and a `card-<account>` key leave the device.
 */
async function cardDueItems(db: StackdDb, asOf: string): Promise<AlertInputs["upcoming"]> {
  const [details, accounts] = await Promise.all([db.card_details.toArray(), db.accounts.toArray()]);
  const linked = new Set(accounts.filter((a) => a.linked).map((a) => a.id));
  const items: AlertInputs["upcoming"] = [];
  for (const d of details) {
    if (!linked.has(d.account_id) || !d.due_date || d.statement_balance_cents === null) continue;
    const plan = await payInFull({
      asOf,
      statementBalanceCents: d.statement_balance_cents,
      statementDate: d.statement_date,
      lastPaymentCents: d.last_payment_cents,
      lastPaymentDate: d.last_payment_date,
      dueDate: d.due_date,
      paydays: [],
    });
    if (plan.status !== "plan" && plan.status !== "no_payday") continue;
    items.push({
      series_id: `card-${d.account_id}`,
      date: d.due_date,
      kind: "bill",
      matched: false,
    });
  }
  return items;
}

async function tagSalt(db: StackdDb): Promise<string> {
  const saved = (await db.settings.get(TAG_SALT_KEY))?.value;
  if (typeof saved === "string" && saved) return saved;
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  const salt = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  await db.settings.put({ key: TAG_SALT_KEY, value: salt, updated_at: new Date().toISOString() });
  return salt;
}

/**
 * The budget alert's items: each line past a level of its plan this month (`budget.pace`, the
 * same reading as Budget's "Close" / "Over"), as a tag and a level only. The category, its
 * name and every amount stay here (invariant 29).
 */
async function budgetItems(db: StackdDb, sources: ScheduleSources): Promise<AlertInputs["budget"]> {
  const pref = sources.prefs.budget_pace;
  if (!pref?.enabled) return [];
  const month = sources.asOf.slice(0, 7);
  const lines: BudgetPaceLine[] = [];
  const summary = sources.budget;
  if (summary && summary.start.slice(0, 7) === month) {
    // A line the person turned off ("Don't alert me for this one") makes no item at all.
    const off = readAlertOff((await db.settings.get(ALERT_OFF_SETTING))?.value);
    // A rolling line's plan includes what it carried in (budget.rollover, December 5, 2026).
    const carried =
      summary.method === "zero_based"
        ? await rolloverCarry(
            db,
            month,
            new Map((await db.categories.toArray()).map((c) => [c.id, c])),
          )
        : undefined;
    lines.push(...alertLines(summary, off, carried));
  }
  // Watches (December 5, 2026) ride the same alert at the same levels, with or without a
  // budget; each goes by `watch:<id>`, so only its 16-letter tag reaches the schedule.
  const watches = await loadWatches(db);
  if (watches.length) {
    const bounds = await monthBounds(sources.asOf);
    const categories = new Map((await db.categories.toArray()).map((c) => [c.id, c]));
    const spent = await watchSpent(db, watches, bounds.start, sources.asOf, categories);
    for (const w of watches)
      lines.push({
        category_id: watchLineId(w),
        planned_cents: w.limit_cents,
        spent_cents: spent.get(w.id) ?? 0,
      });
  }
  if (!lines.length) return [];
  const pace = await budgetPace(month, sources.asOf, lines, alertLevels(pref.threshold));
  if (!pace.items.length) return [];
  const salt = await tagSalt(db);
  const items: AlertInputs["budget"] = [];
  for (const item of pace.items)
    items.push({ tag: await alertsTag(item.category_id, salt), level_bps: item.level_bps });
  return items;
}

/**
 * The growing-debt alert's items (owner decision, November 30, 2026): every credit card on this
 * device, linked or added by hand (a linked card paid in full left out), with its last two whole months of spent and paid from
 * `credit.card_trend` (the same reading as Credit habits). The rule decides; only the card's
 * 16-letter tag reaches the schedule, never the card, its last four or an amount.
 */
async function cardItems(db: StackdDb, sources: ScheduleSources): Promise<AlertInputs["cards"]> {
  if (!sources.prefs.debt_growing?.enabled) return [];
  // A linked card the bank says was paid in full is not debt piling up (owner decision,
  // November 30, 2026; invariant 102): it is left out. A card added by hand keeps the rule.
  const paidInFull = new Set(
    (await db.card_details.toArray())
      .filter((d) => d.carried === "paid_in_full")
      .map((d) => d.account_id),
  );
  // A card added by hand: the person's own "I pay this in full each month" says the same.
  const cards = (await db.accounts.toArray()).filter(
    (a) => a.type === "credit_card" && !(a.linked ? paidInFull.has(a.id) : a.pays_in_full === true),
  );
  if (!cards.length) return [];
  const salt = await tagSalt(db);
  const items: NonNullable<AlertInputs["cards"]> = [];
  for (const card of cards) {
    const rows = await db.entries.where("account_id").equals(card.id).toArray();
    const trend = await cardTrend(
      rows.map((e) => ({ date: e.date, direction: e.direction, amount_cents: e.amount_cents })),
      sources.asOf,
      2,
    );
    items.push({
      tag: await alertsTag(card.id, salt),
      months: trend.months.map((m) => ({
        month: m.month,
        spent_cents: m.spent_cents,
        paid_cents: m.paid_cents,
      })),
    });
  }
  return items;
}

export async function buildInputs(db: StackdDb, sources: ScheduleSources): Promise<AlertInputs> {
  const goals: AlertInputs["goals"] = [];
  for (const g of sources.goals) {
    if (g.kind !== "save" || g.status !== "active" || !g.end_date || !g.target_cents) continue;
    // A grows jar's target is a future cost: its pace is growth.goal_pace on its own screen,
    // never the flat target-over-weeks pace this alert reads.
    if (g.grow) continue;
    const events = (await db.goal_events.where("goal_id").equals(g.id).toArray())
      .sort((a, b) => compareText(a.date, b.date) || compareText(a.created_at, b.created_at))
      .map((e) => ({ type: e.type, date: e.date, amount_cents: e.amount_cents }));
    const p = await goalProgress(
      {
        kind: "save",
        target_cents: g.target_cents,
        start_date: g.start_date,
        end_date: g.end_date,
      },
      events,
      sources.asOf,
    );
    goals.push({
      id: g.id,
      kind: "save",
      start_date: g.start_date,
      end_date: g.end_date,
      target_cents: g.target_cents,
      current_cents: p.current,
    });
  }
  const prefs = sources.prefs;
  return {
    now_local: sources.nowLocal,
    upcoming: [
      ...(sources.upcoming?.items ?? []).map((i) => ({
        series_id: i.series_id,
        date: i.date,
        kind: i.kind,
        matched: i.matched,
      })),
      ...(await cardDueItems(db, sources.asOf)),
    ],
    shortfall:
      sources.projection?.shortfall && sources.projection.first_short_date
        ? {
            first_short_date: sources.projection.first_short_date,
            short_by_cents: sources.projection.short_by_cents,
          }
        : null,
    challenges: sources.challenges,
    goals,
    milestones: sources.milestonesReached,
    budget: await budgetItems(db, sources),
    cards: await cardItems(db, sources),
    prefs: {
      upcoming_expense: {
        enabled: prefs.upcoming_expense?.enabled ?? false,
        lead_days: prefs.upcoming_expense?.lead_days ?? 3,
        time: prefs.upcoming_expense?.time_of_day ?? "09:00",
      },
      shortfall_risk: { enabled: prefs.shortfall_risk?.enabled ?? false },
      challenge_checkin: {
        enabled: prefs.challenge_checkin?.enabled ?? false,
        time: prefs.challenge_checkin?.time_of_day ?? "19:30",
      },
      goal_behind_pace: {
        enabled: prefs.goal_behind_pace?.enabled ?? false,
        periods: prefs.goal_behind_pace?.threshold ?? 1,
      },
      milestone_reached: { enabled: prefs.milestone_reached?.enabled ?? false },
      budget_pace: {
        enabled: prefs.budget_pace?.enabled ?? false,
        time: prefs.budget_pace?.time_of_day ?? "09:00",
      },
      debt_growing: {
        enabled: prefs.debt_growing?.enabled ?? false,
        time: prefs.debt_growing?.time_of_day ?? "09:00",
      },
      weekly_recap: {
        enabled: prefs.weekly_recap?.enabled ?? false,
        day: Number((prefs.weekly_recap?.days ?? "0").split(",")[0]),
        time: prefs.weekly_recap?.time_of_day ?? "09:00",
      },
    },
  };
}

/** Computes the schedule and registers it when it changed since last time. */
export async function syncAlertSchedule(
  db: StackdDb,
  sources: ScheduleSources,
): Promise<number | null> {
  const inputs = await buildInputs(db, sources);
  const { alerts } = await alertsSchedule(inputs);
  const items = alerts.map((a) => ({
    due_at: localToUtc(a.due_local),
    type: a.type,
    dedupe_key: a.dedupe_key,
  }));
  const hash = JSON.stringify(items);
  const last = (await db.settings.get(LAST_HASH_KEY))?.value;
  if (last === hash) return null;
  const r = await backgroundApi.PUT("/api/alerts/schedule", { body: { items: items as never } });
  if (failureOf(r)) return null;
  await db.settings.put({ key: LAST_HASH_KEY, value: hash, updated_at: new Date().toISOString() });
  return items.length;
}

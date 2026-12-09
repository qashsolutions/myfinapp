/**
 * What matters to you? (owner request, December 9, 2026; spec "What matters to you?"): the picks
 * a person taps, in their own order, and each pick's suggested shape from the goal builder's
 * presets. The picks are listed in no order of importance; the order kept is the order tapped.
 */
import type { Goal, GoalKind, StackdDb } from "../../data/db.ts";
import { compareText } from "../../lib/order.ts";
import {
  AMOUNTS,
  DEADLINE_MONTHS,
  GROWS_WHAT,
  HABIT_DAYS,
  HABIT_WHAT,
  PAYOFF_WHAT,
  SPEND_LESS_AMOUNTS,
  WHAT_FOR,
} from "../goals/presets.ts";
import { setPriorities } from "../goals/useGoals.ts";

export interface FirstPick {
  id: string;
  /** What the chip says. */
  label: string;
  kind: GoalKind;
  /** The suggested name for the goal ("" for spend less: the category names it). */
  name: string;
  /** Typed by the person ("Your own"), already checked like a custom jar name. */
  own?: boolean;
}

/** The fixed picks, in no order of importance (the person's tap order is what's kept). */
export const FIRST_PICKS: FirstPick[] = [
  { id: "cushion", label: "A cushion for surprises", kind: "save", name: "Emergency fund" },
  { id: "payoff", label: "Pay off a card or loan", kind: "payoff", name: PAYOFF_WHAT[0] as string },
  { id: "save", label: "Save for something", kind: "save", name: WHAT_FOR[0] as string },
  { id: "spend_less", label: "Spend less on something", kind: "spend_less", name: "" },
  { id: "retire", label: "Retire someday", kind: "save", name: "Retirement" },
  { id: "habit", label: "A habit to build", kind: "habit", name: HABIT_WHAT[0] as string },
];

export type FirstWhen =
  | { kind: "months"; months: number }
  | { kind: "none" }
  | { kind: "custom"; date: string };

/** One pick's goal as it is being shaped (the card's fields). */
export interface FirstShape {
  kind: GoalKind;
  name: string;
  amount: number;
  when: FirstWhen;
  days: number;
  categoryId: string | null;
  /** Usual monthly spend, as typed (spend less only; read by the engine on Make it). */
  baselineText: string;
  /** A save jar that grows over time (the builder's Kids' education and A home). */
  grow: boolean;
}

/** The suggested name for a kind: the pick's own when it's that kind, else the builder's first. */
export function suggestedName(pick: FirstPick, kind: GoalKind): string {
  if (kind === pick.kind) return pick.name;
  if (kind === "payoff") return PAYOFF_WHAT[0] as string;
  if (kind === "habit") return HABIT_WHAT[0] as string;
  if (kind === "spend_less") return "";
  return WHAT_FOR[0] as string;
}

export function suggestedAmount(kind: GoalKind): number {
  return (kind === "spend_less" ? SPEND_LESS_AMOUNTS[2] : AMOUNTS[2]) as number;
}

export function suggestedWhen(pick: FirstPick): FirstWhen {
  // Retiring is years away: no date is the suggestion; any date is still theirs to pick.
  return pick.id === "retire"
    ? { kind: "none" }
    : { kind: "months", months: DEADLINE_MONTHS[1] as number };
}

/** A grows jar's yearly cost rise for this name, when the builder offers one. */
export function growRise(name: string): number | undefined {
  return GROWS_WHAT[name];
}

/** Every field at its suggestion, for a pick shaped as `kind` (its own kind by default). */
export function suggestedShape(pick: FirstPick, kind: GoalKind = pick.kind): FirstShape {
  const name = suggestedName(pick, kind);
  return {
    kind,
    name,
    amount: suggestedAmount(kind),
    when: suggestedWhen(pick),
    days: HABIT_DAYS[0] as number,
    categoryId: null,
    baselineText: "",
    grow: kind === "save" && growRise(name) !== undefined,
  };
}

/**
 * The order to save once goals are made here: every goal already placed keeps its place, then
 * the ones made here in the order the person tapped them. Goals not yet placed (no priority)
 * keep the order they were made, ahead of the new ones. Nothing is removed or reordered.
 */
export function orderWithNew(goals: Goal[], madeInPickOrder: string[]): string[] {
  const made = new Set(madeInPickOrder);
  const sorted = [...goals]
    .filter((g) => g.status !== "archived" && g.group_id === null)
    .sort(
      (a, b) =>
        (a.priority ?? Number.MAX_SAFE_INTEGER) - (b.priority ?? Number.MAX_SAFE_INTEGER) ||
        compareText(a.created_at, b.created_at) ||
        compareText(a.id, b.id),
    );
  const unplaced = new Set(
    sorted.filter((g) => made.has(g.id) && (g.priority ?? null) === null).map((g) => g.id),
  );
  return [
    ...sorted.filter((g) => !unplaced.has(g.id)).map((g) => g.id),
    ...madeInPickOrder.filter((id) => unplaced.has(id)),
  ];
}

/** Places the goals made here after the person's own, in their tap order. */
export async function placeNewGoals(db: StackdDb, madeInPickOrder: string[]): Promise<void> {
  const order = orderWithNew(await db.goals.toArray(), madeInPickOrder);
  await setPriorities(db, order);
}

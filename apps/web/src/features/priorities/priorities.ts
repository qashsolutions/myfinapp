import { useLiveQuery } from "dexie-react-hooks";
import { useDb } from "../../data/DbProvider.tsx";
import { type Goal, newId, type StackdDb } from "../../data/db.ts";
import { customJar } from "../../engine/bridge.ts";
import { todayIso } from "../../lib/format.ts";
import { PICKS, type PriorityPick } from "./shape.ts";

/**
 * What matters to you (owner, December 9, 2026; spec of the same name): the person's priorities,
 * in their own order, kept in `settings` `priorities` (synced like other settings, in the export).
 * Jars link to one through `goals.priority_id`; a priority may have none or many. The order is
 * the person's alone: nothing here sorts, ranks or suggests one.
 */
export const PRIORITIES_SETTING = "priorities";

export type PriorityKind =
  | "cushion"
  | "payoff"
  | "save"
  | "spend_less"
  | "retire"
  | "habit"
  | "own";
const KINDS: ReadonlySet<string> = new Set([
  "cushion",
  "payoff",
  "save",
  "spend_less",
  "retire",
  "habit",
  "own",
]);

export interface Priority {
  id: string;
  kind: PriorityKind;
  /** The chip's words for the six kinds; the person's own name for "own". */
  label: string;
  created_at: string;
  /** "No jar for now", remembered until a jar joins it. */
  no_jar?: boolean;
}

/**
 * A saved list made whole without the engine: anything not a priority is dropped, unknown kinds
 * too, a repeated id or a second of the same fixed kind keeps the one listed earlier, and the six
 * kinds read their chip's words. Never throws.
 */
export function healStructure(raw: unknown): Priority[] {
  if (!Array.isArray(raw)) return [];
  const ids = new Set<string>();
  const kinds = new Set<string>();
  const out: Priority[] = [];
  for (const item of raw) {
    if (typeof item !== "object" || item === null || Array.isArray(item)) continue;
    const r = item as Record<string, unknown>;
    if (typeof r.id !== "string" || r.id === "" || ids.has(r.id)) continue;
    if (typeof r.kind !== "string" || !KINDS.has(r.kind)) continue;
    const kind = r.kind as PriorityKind;
    let label: string;
    if (kind === "own") {
      if (typeof r.label !== "string") continue;
      label = r.label;
    } else {
      if (kinds.has(kind)) continue;
      kinds.add(kind);
      label = pickFor(kind).label;
    }
    ids.add(r.id);
    out.push({
      id: r.id,
      kind,
      label,
      created_at: typeof r.created_at === "string" ? r.created_at : "",
      ...(r.no_jar === true ? { no_jar: true } : {}),
    });
  }
  return out;
}

/** The saved list, with each own name checked by the custom jar's name rule (1 to 10 characters). */
export async function readPriorities(raw: unknown): Promise<Priority[]> {
  const out: Priority[] = [];
  const today = todayIso();
  for (const p of healStructure(raw)) {
    if (p.kind !== "own") {
      out.push(p);
      continue;
    }
    try {
      const r = await customJar(p.label, 1, null, today);
      out.push({ ...p, label: r.goal.title });
    } catch {
      // A name the rule refuses is dropped; its jars stay and read as not linked.
    }
  }
  return out;
}

export function usePriorities(): Priority[] | undefined {
  const { db } = useDb();
  return useLiveQuery(
    async () => readPriorities((await db.settings.get(PRIORITIES_SETTING))?.value),
    [db],
  );
}

export async function savePriorities(db: StackdDb, list: Priority[]): Promise<void> {
  await db.settings.put({
    key: PRIORITIES_SETTING,
    value: list.map((p) => ({ ...p })),
    updated_at: new Date().toISOString(),
  });
}

/** Changes the saved list as it is now (never a copy read earlier). */
export async function changePriorities(
  db: StackdDb,
  change: (list: Priority[]) => Priority[],
): Promise<Priority[]> {
  const next = change(healStructure((await db.settings.get(PRIORITIES_SETTING))?.value));
  await savePriorities(db, next);
  return next;
}

export function newPriority(kind: PriorityKind, label: string): Priority {
  return {
    id: `p-${newId()}`,
    kind,
    label: kind === "own" ? label : pickFor(kind).label,
    created_at: new Date().toISOString(),
  };
}

/** The menu's chip for a kind; an own priority is shaped like "Save for something". */
export function pickFor(kind: PriorityKind, label = ""): PriorityPick {
  if (kind === "own") return { id: "own", label, kind: "save", name: label, own: true };
  return PICKS.find((p) => p.id === kind) as PriorityPick;
}

/** The person's own jars (a challenge's jar is the challenge's, never a priority's). */
export function ownJars(goals: Goal[]): Goal[] {
  return goals.filter((g) => g.status !== "archived" && g.group_id === null);
}

/** A jar joins a priority (leaving any other); "No jar for now" no longer applies there. */
export async function linkJar(db: StackdDb, goalId: string, priorityId: string): Promise<void> {
  await db.goals.update(goalId, {
    priority_id: priorityId,
    priority_left_as_is: false,
    updated_at: new Date().toISOString(),
  });
  await changePriorities(db, (list) =>
    list.map((p) =>
      p.id === priorityId && p.no_jar
        ? { id: p.id, kind: p.kind, label: p.label, created_at: p.created_at }
        : p,
    ),
  );
}

/** Every jar of these priorities leaves them; returns which jar was in which, for Undo. */
export async function unlinkJars(
  db: StackdDb,
  priorityIds: string[],
): Promise<Array<[goalId: string, priorityId: string]>> {
  const ids = new Set(priorityIds);
  const linked = (await db.goals.toArray()).filter(
    (g) => g.priority_id != null && ids.has(g.priority_id),
  );
  const stamp = new Date().toISOString();
  for (const g of linked) await db.goals.update(g.id, { priority_id: null, updated_at: stamp });
  return linked.map((g) => [g.id, g.priority_id as string]);
}

/** Puts a list and its jars back as they were (Undo after Remove or Edit). */
export async function restorePriorities(
  db: StackdDb,
  list: Priority[],
  links: Array<[goalId: string, priorityId: string]>,
): Promise<void> {
  await savePriorities(db, list);
  const stamp = new Date().toISOString();
  for (const [goalId, priorityId] of links) {
    const goal = await db.goals.get(goalId);
    // A jar linked somewhere else since stays where the person put it.
    if (goal && (goal.priority_id ?? null) === null)
      await db.goals.update(goalId, { priority_id: priorityId, updated_at: stamp });
  }
}

/** "Leave as is": the jar stays out of every priority and is not asked about again. */
export async function leaveAsIs(db: StackdDb, goalId: string): Promise<void> {
  await db.goals.update(goalId, {
    priority_left_as_is: true,
    updated_at: new Date().toISOString(),
  });
}

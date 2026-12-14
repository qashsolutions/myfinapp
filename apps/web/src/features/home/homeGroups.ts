import type { HomeCardId } from "./homeLayout.ts";

/**
 * One focus, then parents (owner, December 14, 2026: "one focus visual"; "our view should
 * always be parent-child"). This month is the answer at the top and the next move sits under
 * it; every other card belongs to exactly one parent, opened by its button under the answer.
 */
export const HOME_GROUPS = [
  { id: "recent", label: "Recent", cards: ["recent", "inbox", "refunds"] },
  { id: "spending", label: "Spending", cards: ["flow", "where", "budget", "watch", "sub_check"] },
  { id: "money", label: "Your money", cards: ["worth", "covered", "debt_free", "credit"] },
  { id: "ahead", label: "Ahead", cards: ["next30", "glance", "paycheck"] },
  {
    id: "goals",
    label: "Goals",
    cards: ["priorities", "aside", "streak", "checkin", "challenge", "owed", "month_review"],
  },
  { id: "todo", label: "To do", cards: ["found", "setup"] },
] as const satisfies ReadonlyArray<{ id: string; label: string; cards: readonly HomeCardId[] }>;

export type HomeGroupId = (typeof HOME_GROUPS)[number]["id"];

/** Always drawn, never under a parent. */
export const TOP_CARDS: readonly HomeCardId[] = ["kept", "move"];

/** The parent a card sits under. */
export const GROUP_OF: ReadonlyMap<HomeCardId, HomeGroupId> = new Map(
  HOME_GROUPS.flatMap((g) => g.cards.map((c) => [c as HomeCardId, g.id] as const)),
);

/** The parents open on this device (a per-device convenience; none by default). */
export const OPEN_KEY = "stackd.home.open";

export function readOpen(): HomeGroupId[] {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(OPEN_KEY) ?? "[]");
    if (!Array.isArray(raw)) return [];
    return HOME_GROUPS.map((g) => g.id).filter((id) => raw.includes(id));
  } catch {
    return [];
  }
}

export function writeOpen(ids: readonly HomeGroupId[]): void {
  try {
    if (ids.length > 0) localStorage.setItem(OPEN_KEY, JSON.stringify(ids));
    else localStorage.removeItem(OPEN_KEY);
  } catch {
    // Private mode: the choice lasts this visit only.
  }
}

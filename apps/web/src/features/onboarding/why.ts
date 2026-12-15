import { useLiveQuery } from "dexie-react-hooks";
import { useDb } from "../../data/DbProvider.tsx";
import type { HomeGroupId } from "../home/homeGroups.ts";

/**
 * What brings you to Qash, and what each answer puts first (owner, December 14, 2026: use it to
 * order views, never to hide anything or change a number). One table; every screen reads it.
 */
export const WHY_KEY = "onboarding.why";

type SetupStepId = "goals" | "money" | "pay" | "budget" | "split" | "safe" | "home";

export interface WhyReason {
  id: string;
  label: string;
  icon: string;
  /** Home parents opened and put first. */
  home: HomeGroupId[];
  /** Make Qash yours steps put first. */
  setup: SetupStepId[];
  /** Insights cards put first (only while the person hasn't arranged Insights). */
  insights: string[];
}

export const WHY_GROUPS: Array<{ label: string; reasons: WhyReason[] }> = [
  {
    label: "Your money",
    reasons: [
      {
        id: "all",
        label: "See it all in one place",
        icon: "stack",
        home: ["money", "recent"],
        setup: ["money"],
        insights: ["money", "worth"],
      },
      {
        id: "invest",
        label: "Track investments",
        icon: "growth",
        home: ["money"],
        setup: ["money"],
        insights: ["worth"],
      },
      {
        id: "partner",
        label: "With my partner",
        icon: "two",
        home: ["goals"],
        setup: ["split", "goals"],
        insights: ["budget"],
      },
    ],
  },
  {
    label: "Your goals",
    reasons: [
      {
        id: "spend",
        label: "Spend less",
        icon: "down",
        home: ["spending"],
        setup: ["budget"],
        insights: ["money", "spending", "sorted"],
      },
      {
        id: "save",
        label: "Save for a goal",
        icon: "jar",
        home: ["goals"],
        setup: ["goals"],
        insights: ["budget", "whatif"],
      },
      {
        id: "debt",
        label: "Pay off debt",
        icon: "card",
        home: ["money"],
        setup: ["money", "pay"],
        insights: ["credit", "whatif"],
      },
    ],
  },
];

export const WHY_REASONS: WhyReason[] = WHY_GROUPS.flatMap((g) => g.reasons);

export const WHY_ICONS: Record<string, string> = {
  stack: "M4 7h16M4 12h16M4 17h10",
  growth: "M4 18l5-5 4 3 7-8M15 8h5v5",
  two: "M9 11a3 3 0 100-6 3 3 0 000 6zm7 0a3 3 0 100-6M3 20c0-3 3-5 6-5s6 2 6 5m2-5c2.5 0 4 2 4 5",
  down: "M12 4v14m0 0l-5-5m5 5l5-5",
  jar: "M8 4h8M7 7h10v11a2 2 0 01-2 2H9a2 2 0 01-2-2V7zm3 6h4",
  card: "M3 7h18v10H3zM3 11h18M7 15h3",
};

export type WhySaved = { picked: string[] } | "skipped";

/** The reasons picked, in table order; [] when skipped or unanswered; undefined while reading. */
export function usePicked(): WhyReason[] | undefined {
  const { db } = useDb();
  const saved = useLiveQuery(
    async () => ({ value: (await db.settings.get(WHY_KEY))?.value as WhySaved | undefined }),
    [db],
  );
  if (!saved) return undefined;
  const v = saved.value;
  if (!v || v === "skipped") return [];
  return WHY_REASONS.filter((r) => v.picked.includes(r.id));
}

/** `ids` with the ones the picks name moved to the front, picks' order first, otherwise as given. */
export function firstThese<T extends string>(ids: readonly T[], first: readonly string[]): T[] {
  const lead = [...new Set(first)].filter((id): id is T => (ids as readonly string[]).includes(id));
  return [...lead, ...ids.filter((id) => !lead.includes(id))];
}

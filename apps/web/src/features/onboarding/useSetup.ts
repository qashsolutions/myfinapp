import { useLiveQuery } from "dexie-react-hooks";
import { KEY_SETTING } from "../../data/backup/sync.ts";
import { useDb } from "../../data/DbProvider.tsx";
import { healStructure, PRIORITIES_SETTING } from "../priorities/priorities.ts";
import { firstThese, WHY_KEY, WHY_REASONS } from "./why.ts";

/**
 * "Make Qash yours" (owner, October 20, 2026: onboarding as choices, not a wizard; every step is
 * the person's to take, in any order, or not at all). Each step is done when the thing exists,
 * so it reads the same wherever the person did it.
 */
export interface SetupStep {
  id: "goals" | "money" | "pay" | "budget" | "split" | "safe" | "home";
  title: string;
  line: string;
  to: string;
  done: boolean;
}

const DISMISSED = "onboarding.done";

export function useSetup(): { steps: SetupStep[]; left: number; dismissed: boolean } | undefined {
  const { db } = useDb();
  return useLiveQuery(async () => {
    const [entries, pay, budgets, priorities, splits, key, layout, dismissed, why] =
      await Promise.all([
        db.entries.count(),
        db.settings.get("pay"),
        db.budgets.count(),
        db.settings.get(PRIORITIES_SETTING),
        // A split group's key is on this device once the person is in one (splitSync.ts).
        db.settings.where("key").startsWith("split.key.").count(),
        db.settings.get(KEY_SETTING),
        db.settings.get("home.layout"),
        db.settings.get(DISMISSED),
        db.settings.get(WHY_KEY),
      ]);
    const steps: SetupStep[] = [
      {
        // What matters to you (owner, December 9, 2026): opens Home's card of the same name; done
        // once the person has one priority of their own.
        id: "goals",
        title: "What matters to you?",
        line: "Your priorities, in your order",
        to: "/?focus=priorities",
        done: healStructure(priorities?.value).length > 0,
      },
      {
        id: "money",
        title: "Add your money",
        line: "From a statement, a bank, or by hand",
        to: "/import",
        done: entries > 0,
      },
      {
        id: "pay",
        title: "Your pay",
        line: "Unlocks safe to spend and the 30-day view",
        to: "/budget",
        done: Boolean(pay),
      },
      {
        id: "budget",
        title: "Budget your way",
        line: "Try 50/30/20, or give every dollar a job",
        to: "/budget",
        done: budgets > 0,
      },
      {
        // Owner, December 2, 2026: Splits was buried; friends join free, so it's worth a step.
        id: "split",
        title: "Split a bill",
        line: "Friends join free. Qash never moves money.",
        to: "/splits/one",
        done: splits > 0,
      },
      {
        id: "safe",
        title: "Keep your data safe",
        line: "A locked backup and your own recovery key",
        to: "/me/security",
        done: Boolean(key),
      },
      {
        id: "home",
        title: "Arrange your Home",
        line: "Put the cards you care about first",
        to: "/?customize=1",
        done: Boolean(layout),
      },
    ];
    // What brings you to Qash puts its steps first (December 14, 2026); nothing is dropped.
    const picked = WHY_REASONS.filter((r) => whyPicked(why?.value).includes(r.id));
    const order = firstThese(
      steps.map((st) => st.id),
      picked.flatMap((r) => r.setup),
    );
    const ordered = order.flatMap((id) => steps.filter((st) => st.id === id));
    return {
      steps: ordered,
      left: steps.filter((s) => !s.done).length,
      dismissed: Boolean(dismissed?.value),
    };
  }, [db]);
}

function whyPicked(v: unknown): string[] {
  return v && typeof v === "object" && Array.isArray((v as { picked?: unknown }).picked)
    ? ((v as { picked: unknown[] }).picked.filter((x) => typeof x === "string") as string[])
    : [];
}

export async function finishSetup(db: ReturnType<typeof useDb>["db"]): Promise<void> {
  await db.settings.put({ key: DISMISSED, value: true, updated_at: new Date().toISOString() });
}

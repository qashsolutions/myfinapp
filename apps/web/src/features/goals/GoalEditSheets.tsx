import { useId } from "react";
import { useDb } from "../../data/DbProvider.tsx";
import type { Goal } from "../../data/db.ts";
import { addMonths, customJar, parseAmount } from "../../engine/bridge.ts";
import { formatCents } from "../../lib/format.ts";
import { compareText } from "../../lib/order.ts";
import { CustomValueSheet } from "./CustomValueSheet.tsx";
import { customMessage } from "./goalMessages.ts";
import { AMOUNTS, DEADLINE_MONTHS, SPEND_LESS_AMOUNTS } from "./presets.ts";

/**
 * Change a goal's amount or date after it was made (Goal check-in, December 9, 2026): the
 * builder's own choices (presets.ts) and the same check (`goals_custom.jar` through
 * `customJar`, `customMessage`), so a value the builder refuses is refused here too.
 */

/** A save jar with a set amount, or a spend-less goal; never a grows jar, habit or challenge. */
export function canChangeAmount(goal: Goal): boolean {
  if (goal.group_id) return false;
  if (goal.kind === "spend_less") return true;
  return goal.kind === "save" && !goal.grow && !goal.is_ongoing;
}

/** A save jar or a payoff with a date to move; never a grows jar, habit or spend-less month. */
export function canChangeDate(goal: Goal): boolean {
  if (goal.group_id || goal.grow || goal.is_ongoing) return false;
  return goal.kind === "save" || goal.kind === "payoff";
}

async function update(db: ReturnType<typeof useDb>["db"], id: string, change: Partial<Goal>) {
  await db.goals.update(id, { ...change, updated_at: new Date().toISOString() });
}

export function ChangeAmountSheet({
  goal,
  today,
  onClose,
  onChanged,
}: {
  goal: Goal | null;
  today: string;
  onClose: () => void;
  onChanged?: (goal: Goal) => void;
}) {
  const { db } = useDb();
  const ids = useId();
  const presets = goal?.kind === "spend_less" ? SPEND_LESS_AMOUNTS : AMOUNTS;
  async function save(cents: number) {
    if (!goal) return;
    await update(db, goal.id, { target_cents: cents });
    onChanged?.(goal);
  }
  return (
    <CustomValueSheet
      open={goal !== null}
      onClose={onClose}
      title={goal?.kind === "spend_less" ? "Save how much?" : "How much?"}
      name={`${ids}-amount`}
      options={presets.map((a) => [String(a), formatCents(a)])}
      value={String(goal?.target_cents ?? "")}
      onPick={(v) => void save(Number(v))}
      custom={{
        label: "Or any amount",
        placeholder: "1,500",
        type: "decimal",
        commit: async (text) => {
          try {
            const cents = await parseAmount(text);
            const r = await customJar("Jar", cents, null, today);
            await save(r.goal.target_cents);
            return null;
          } catch (err) {
            return customMessage(err);
          }
        },
      }}
    />
  );
}

export function ChangeDateSheet({
  goal,
  today,
  onClose,
  onChanged,
}: {
  goal: Goal | null;
  today: string;
  onClose: () => void;
  onChanged?: (goal: Goal) => void;
}) {
  const { db } = useDb();
  const ids = useId();
  /** The date through the jar check, and never before the goal starts. */
  async function check(date: string | null): Promise<string | null> {
    if (!goal) return null;
    try {
      const r = await customJar("Jar", goal.target_cents ?? 100, date, today);
      const end = r.goal.end_date;
      if (end && compareText(end, goal.start_date) < 0) return "Pick a date after it starts.";
      await update(db, goal.id, { end_date: end });
      onChanged?.(goal);
      return null;
    } catch (err) {
      return customMessage(err);
    }
  }
  return (
    <CustomValueSheet
      open={goal !== null}
      onClose={onClose}
      title="By when?"
      name={`${ids}-when`}
      options={[
        ...DEADLINE_MONTHS.map((m) => [String(m), `In ${m} months`] as [string, string]),
        ["none", "No deadline"],
      ]}
      value={goal && goal.end_date === null ? "none" : ""}
      onPick={(v) =>
        void (v === "none" ? check(null) : addMonths(today, Number(v)).then((d) => check(d)))
      }
      custom={{ label: "Or pick a date", type: "date", min: today, commit: check }}
    />
  );
}

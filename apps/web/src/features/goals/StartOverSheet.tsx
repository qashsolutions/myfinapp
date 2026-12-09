import { Button, Sheet } from "@stackd/ui";
import { useDb } from "../../data/DbProvider.tsx";
import type { Goal } from "../../data/db.ts";
import { showUndo } from "../entries/undoToast.ts";
import { startOver, undoStartOver } from "./useGoalScores.ts";

/**
 * "Start over from today" (December 9, 2026): the pace counts from today. History stays, and
 * money in so far still counts toward the amount. Undo puts the old start back.
 */
export function StartOverSheet({
  goal,
  today,
  onClose,
  onDone,
}: {
  goal: Goal | null;
  today: string;
  onClose: () => void;
  /** After the restart is saved (the check-in marks the goal looked at). */
  onDone?: (goal: Goal) => void;
}) {
  const { db } = useDb();
  async function confirm() {
    if (!goal) return;
    const before = await startOver(db, goal, today);
    onClose();
    onDone?.(goal);
    showUndo(`${goal.title} starts over today`, () => {
      void undoStartOver(db, goal.id, before);
    });
  }
  return (
    <Sheet open={goal !== null} onClose={onClose} title="Start over from today?">
      <p>Your pace counts from today. Your history stays. Money in so far still counts.</p>
      <Button block onClick={() => void confirm()}>
        Start over
      </Button>
      <Button variant="secondary" block onClick={onClose}>
        Keep it as is
      </Button>
    </Sheet>
  );
}

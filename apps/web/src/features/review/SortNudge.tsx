import { Button, Card } from "@stackd/ui";
import { useEffect, useState } from "react";
import { useNavigate } from "react-router";
import { Word } from "../../app/layout/Word.tsx";
import type { Entry } from "../../data/db.ts";
import type { MonthTotals } from "../../engine/bridge.ts";
import { UNSORTED_LINE_BPS, unsortedOf } from "./unsorted.ts";

/**
 * Money in & out's nudge to sort (invariant 132): at the top once enough of the month's
 * spending has no category to throw the numbers off; hidden below the line.
 */
export function SortNudge({
  entries,
  totals,
}: {
  entries: Entry[] | undefined;
  totals: MonthTotals | null | undefined;
}) {
  const navigate = useNavigate();
  const [facts, setFacts] = useState<{ count: number; share_bps: number } | null>(null);
  useEffect(() => {
    if (!entries || !totals) return;
    let alive = true;
    void unsortedOf(entries, totals).then((f) => {
      if (alive) setFacts(f);
    });
    return () => {
      alive = false;
    };
  }, [entries, totals]);
  if (!facts || facts.count === 0 || facts.share_bps < UNSORTED_LINE_BPS) return null;
  return (
    <Card as="section" aria-label="Sort your spending">
      <Word>Sort</Word>
      <p>
        {Math.round(facts.share_bps / 100)}% of this month's spending has no category. Your numbers
        will be off.
      </p>
      <Button block onClick={() => navigate("/review")}>
        Sort {facts.count}
      </Button>
    </Card>
  );
}

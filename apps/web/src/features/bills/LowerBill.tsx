import { Button, Card, Sheet } from "@stackd/ui";
import { useLiveQuery } from "dexie-react-hooks";
import { useEffect, useId, useMemo, useState } from "react";
import { Word } from "../../app/layout/Word.tsx";
import { useDb } from "../../data/DbProvider.tsx";
import type { RecurringSeries } from "../../data/db.ts";
import { yearlyCost } from "../../engine/bridge.ts";
import { formatCents } from "../../lib/format.ts";
import { ChoiceChips } from "../goals/CustomValueSheet.tsx";

/** "Not now" on the card, per month. */
export const LOWER_HIDDEN = "bills.lower_hidden";

const KINDS: Array<[string, string]> = [
  ["internet", "Internet & TV"],
  ["phone", "Phone"],
  ["insurance", "Insurance"],
  ["other", "Something else"],
];

/** Plain steps that work for most bills: what to say, in order. */
const STEPS = [
  "Look up what new customers pay.",
  "Call and ask for that price.",
  "Say you're thinking of leaving.",
  "Ask for the team that keeps customers.",
  "Write down who you spoke to.",
];

const TIPS: Record<string, string[]> = {
  internet: [
    "Ask about this year's offers.",
    "Return equipment you don't use.",
    "Check you need that speed.",
  ],
  phone: ["Check how much data you use.", "Ask about smaller plans.", "Look at prepaid plans too."],
  insurance: [
    "Get two other quotes first.",
    "Ask about a higher deductible.",
    "Ask about bundling home and car.",
  ],
  other: ["Ask if there's a cheaper plan.", "Ask about paying yearly."],
};

/**
 * Lower a bill (owner, December 5, 2026): Bills names the biggest bill and what it costs a year
 * (the engine's yearly cost), then plain steps to ask for less, by kind. "It worked" opens the
 * bill to change its amount, so the forecast and alerts follow. No links, no third party.
 */
export function LowerBill({
  series,
  month,
  onEdit,
}: {
  series: RecurringSeries[];
  month: string;
  onEdit: (s: RecurringSeries) => void;
}) {
  const { db } = useDb();
  const ids = useId();
  // Wrapped so "no setting yet" (shown) differs from still loading (undefined).
  const hidden = useLiveQuery(
    async () => ({ month: (await db.settings.get(LOWER_HIDDEN))?.value ?? null }),
    [db],
  );
  const [top, setTop] = useState<{ series: RecurringSeries; yearly: number } | null>(null);
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState("internet");
  const bills = useMemo(() => series.filter((s) => s.kind === "bill"), [series]);
  useEffect(() => {
    let alive = true;
    void (async () => {
      if (!bills.length) return setTop(null);
      const cost = await yearlyCost(
        bills.map((s) => ({
          id: s.id,
          label: s.label,
          interval: s.interval,
          expected_cents: s.expected_cents,
        })),
      );
      const first = cost.items[0];
      const found = first ? bills.find((s) => s.id === first.id) : undefined;
      if (alive) setTop(found && first ? { series: found, yearly: first.yearly_cents } : null);
    })();
    return () => {
      alive = false;
    };
  }, [bills]);
  if (!top || !hidden || hidden.month === month) return null;
  return (
    <>
      <Card as="section" aria-label="Lower a bill">
        <Word>Lower</Word>
        <p className="sk-card__eyebrow">
          {top.series.label} costs {formatCents(top.yearly)} a year. Ask for less.
        </p>
        <div className="lower-acts">
          <Button size="sm" onClick={() => setOpen(true)}>
            How to ask
          </Button>
          <Button
            size="sm"
            variant="secondary"
            onClick={() =>
              db.settings.put({
                key: LOWER_HIDDEN,
                value: month,
                updated_at: new Date().toISOString(),
              })
            }
          >
            Not now
          </Button>
        </div>
      </Card>
      <Sheet open={open} onClose={() => setOpen(false)} title={`Lower ${top.series.label}`}>
        <p className="auth__label">What kind of bill?</p>
        <ChoiceChips name={`${ids}-kind`} options={KINDS} value={kind} onPick={setKind} />
        <ol className="lower-steps" aria-label="What to do">
          {STEPS.map((s) => (
            <li key={s}>{s}</li>
          ))}
        </ol>
        <ul className="lower-tips" aria-label="Tips for this kind">
          {(TIPS[kind] ?? []).map((s) => (
            <li key={s}>{s}</li>
          ))}
        </ul>
        <Button
          block
          onClick={() => {
            setOpen(false);
            onEdit(top.series);
          }}
        >
          It worked: update the amount
        </Button>
      </Sheet>
    </>
  );
}

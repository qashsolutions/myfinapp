import { Button, Card } from "@stackd/ui";
import { useEffect, useState } from "react";
import { Word } from "../../app/layout/Word.tsx";
import { counted, type Entry } from "../../data/db.ts";
import { downloadBytes, entriesCsv } from "../../data/export.ts";
import { periodTotals, roundDiv } from "../../engine/bridge.ts";
import { formatCents, formatDay } from "../../lib/format.ts";
import { compareText } from "../../lib/order.ts";
import type { Lookups } from "../entries/useEntries.ts";
import { toRuleEntry } from "./ruleEntries.ts";

interface Facts {
  inCents: number;
  outCents: number;
  averageOut: number | null;
  largestOut: Entry | null;
  largestIn: Entry | null;
  first: string;
  last: string;
}

/** For tests: the last CSV built, since jsdom has no downloads. */
export const csvState: { last: { name: string; text: string } | null } = { last: null };

/**
 * The list's summary (owner, December 5, 2026, after Monarch's transactions summary): how many,
 * the average out, the largest each way, what came in and went out (the engine's period totals
 * over what's shown), the first and last day, and Download CSV built on the device.
 */
export function TransactionSummary({
  entries,
  lookups,
  label,
}: {
  entries: Entry[];
  lookups: Lookups | undefined;
  /** For the file's name, e.g. "2026-10". */
  label: string;
}) {
  const [facts, setFacts] = useState<Facts | null>(null);
  useEffect(() => {
    if (!lookups || entries.length === 0) {
      setFacts(null);
      return;
    }
    let alive = true;
    void (async () => {
      const dates = entries.map((e) => e.date).sort(compareText);
      const first = dates[0] ?? "";
      const last = dates.at(-1) ?? "";
      const rows = counted(entries).map((e) => toRuleEntry(e, lookups.categories));
      const totals = await periodTotals(first, last, rows);
      const outs = counted(entries).filter((e) => e.direction === "out" && !e.is_transfer);
      const ins = counted(entries).filter((e) => e.direction === "in" && !e.is_transfer);
      const pick = (list: Entry[]) =>
        list.reduce<Entry | null>((m, e) => (!m || e.amount_cents > m.amount_cents ? e : m), null);
      const averageOut = outs.length ? await roundDiv(totals.out_cents, outs.length) : null;
      if (alive)
        setFacts({
          inCents: totals.in_cents,
          outCents: totals.out_cents,
          averageOut,
          largestOut: pick(outs),
          largestIn: pick(ins),
          first,
          last,
        });
    })();
    return () => {
      alive = false;
    };
  }, [entries, lookups]);
  if (!facts || !lookups) return null;
  const download = () => {
    const bytes = entriesCsv(
      entries,
      (id) => (id ? (lookups.categories.get(id)?.name ?? "") : ""),
      (id) => lookups.accounts.get(id)?.label ?? "",
    );
    const name = `qash-transactions-${label}.csv`;
    csvState.last = { name, text: new TextDecoder().decode(bytes) };
    downloadBytes(bytes, name, "text/csv");
  };
  const rows: Array<[string, string]> = [
    ["Money in", formatCents(facts.inCents)],
    ["Money out", formatCents(facts.outCents)],
    ...(facts.largestOut
      ? ([
          [
            "Largest out",
            `${formatCents(facts.largestOut.amount_cents)} · ${facts.largestOut.merchant}`,
          ],
        ] as Array<[string, string]>)
      : []),
    ...(facts.largestIn
      ? ([
          [
            "Largest in",
            `${formatCents(facts.largestIn.amount_cents)} · ${facts.largestIn.merchant}`,
          ],
        ] as Array<[string, string]>)
      : []),
    ["First", formatDay(facts.first)],
    ["Last", formatDay(facts.last)],
  ];
  return (
    <Card as="section" aria-label="Summary" className="txn-summary">
      <Word>{String(entries.length)}</Word>
      <p className="txn-summary__line">
        {entries.length === 1 ? "transaction" : "transactions"}
        {facts.averageOut !== null ? ` · average ${formatCents(facts.averageOut)} out` : ""}
      </p>
      <dl className="txn-summary__rows">
        {rows.map(([k, v]) => (
          <div className="txn-summary__row" key={k}>
            <dt>{k}</dt>
            <dd>{v}</dd>
          </div>
        ))}
      </dl>
      <Button variant="secondary" block onClick={download}>
        Download CSV
      </Button>
    </Card>
  );
}

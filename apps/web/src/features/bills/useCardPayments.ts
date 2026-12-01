import { useLiveQuery } from "dexie-react-hooks";
import { useEffect, useState } from "react";
import { covers, useCoverageStart } from "../../data/coverage.ts";
import { useDb } from "../../data/DbProvider.tsx";
import { counted, type Debt, entriesBetween, ignoreClosed } from "../../data/db.ts";
import {
  addMonths,
  cashSeries,
  monthBounds,
  monthTotals,
  ratioBps,
  roundDiv,
} from "../../engine/bridge.ts";
import { compareText } from "../../lib/order.ts";
import { tidyName } from "../../lib/tidyName.ts";
import { useLookups } from "../entries/useEntries.ts";
import { toRuleEntry } from "../money/ruleEntries.ts";
import { ruleText } from "../review/review.ts";

/**
 * Your cards (owner, November 30, 2026: "help them track their credit cards ... and pay them
 * down faster"): what was paid to each card or loan Qash sees payments to (Debt payoff, money
 * out, not a transfer), by issuer, for the last 6 whole months the data covers (invariant 51),
 * and the share of last month's money in that went to them. Facts from the bank only; a card
 * the person tracks shows its balance beside them.
 */
export const CARD_MONTHS = 6;
const DEBT_PAYOFF = "cat-debt-payoff";

export interface IssuerPayments {
  issuer: string;
  /** One per whole month, oldest first: { month: "YYYY-MM", paid_cents }. */
  months: Array<{ month: string; paid_cents: number }>;
  lastMonthCents: number;
  /** The last 3 months against the 3 before (null with under 6 whole months). */
  change: { recentCents: number; beforeCents: number } | null;
  tracked: Debt | null;
  /** What's usually paid a month: the last 3 months ÷ 3, else last month (Track it's prefill). */
  usualCents: number | null;
}

export interface CardPayments {
  issuers: IssuerPayments[];
  lastMonth: string;
  lastMonthPaidCents: number;
  /** Last month's payments ÷ last month's money in, in bps; null when nothing came in. */
  shareBps: number | null;
}

/** The issuer as people say it: the first word of the tidied bank text ("Citi"). */
export function issuerOf(text: string): string {
  return tidyName(text).split(" ")[0] ?? text;
}

export function useCardPayments(today: string): CardPayments | null | undefined {
  const { db } = useDb();
  const lookups = useLookups();
  const coverage = useCoverageStart();
  const [range, setRange] = useState<{ start: string; end: string; months: string[] } | null>(null);
  useEffect(() => {
    let alive = true;
    void (async () => {
      const thisMonth = await monthBounds(today);
      const end = (await monthBounds(await addMonths(thisMonth.start, -1))).end;
      const months: string[] = [];
      for (let i = CARD_MONTHS; i >= 1; i--)
        months.push((await addMonths(thisMonth.start, -i)).slice(0, 7));
      if (alive) setRange({ start: `${months[0]}-01`, end, months });
    })().catch(ignoreClosed);
    return () => {
      alive = false;
    };
  }, [today]);
  const entries = useLiveQuery(
    () => (range ? entriesBetween(db, range.start, range.end) : Promise.resolve(undefined)),
    [db, range],
  );
  const debts = useLiveQuery(() => db.debts.toArray(), [db]);
  const [view, setView] = useState<CardPayments | null | undefined>(undefined);
  useEffect(() => {
    if (!range || !entries || !lookups || !debts || coverage === undefined) return;
    let alive = true;
    void (async () => {
      // Only whole months the data covers (invariant 51).
      const months = range.months.filter((m) => covers(coverage, `${m}-01`));
      if (months.length === 0) {
        if (alive) setView(null);
        return;
      }
      const from = `${months[0]}-01`;
      const rows = counted(entries).filter(
        (e) =>
          e.date >= from &&
          e.direction === "out" &&
          !e.is_transfer &&
          !e.split_parent_id &&
          e.category_id === DEBT_PAYOFF,
      );
      const byIssuer = new Map<string, typeof rows>();
      for (const e of rows) {
        const k = issuerOf(ruleText(e));
        byIssuer.set(k, [...(byIssuer.get(k) ?? []), e]);
      }
      const issuers: IssuerPayments[] = [];
      for (const [issuer, list] of byIssuer) {
        const series = await cashSeries(
          from,
          range.end,
          "month",
          list.map((e) => toRuleEntry(e, lookups.categories)),
        );
        const paid = months.map((m) => ({
          month: m,
          paid_cents: series.steps.find((s) => s.start.startsWith(m))?.out_cents ?? 0,
        }));
        const sum = (xs: typeof paid) => xs.reduce((n, x) => n + x.paid_cents, 0);
        const tracked =
          debts.find((d) => d.payee && issuerOf(d.payee) === issuer) ??
          debts.find((d) => d.label.toUpperCase() === issuer.toUpperCase()) ??
          null;
        const recent = paid.length >= 3 ? sum(paid.slice(-3)) : 0;
        const lastPaid = paid[paid.length - 1]?.paid_cents ?? 0;
        issuers.push({
          usualCents: paid.length >= 3 ? await roundDiv(recent, 3) : lastPaid || null,
          issuer,
          months: paid,
          lastMonthCents: paid[paid.length - 1]?.paid_cents ?? 0,
          change:
            paid.length >= 6
              ? { recentCents: sum(paid.slice(-3)), beforeCents: sum(paid.slice(-6, -3)) }
              : null,
          tracked,
        });
      }
      // Most paid last month first, then by name.
      issuers.sort(
        (a, b) => b.lastMonthCents - a.lastMonthCents || compareText(a.issuer, b.issuer),
      );
      const lastMonth = months[months.length - 1] as string;
      const lastMonthPaidCents = issuers.reduce((n, i) => n + i.lastMonthCents, 0);
      const last = await monthTotals(
        `${lastMonth}-01`,
        counted(entries).map((e) => toRuleEntry(e, lookups.categories)),
      );
      const shareBps = last.in_cents > 0 ? await ratioBps(lastMonthPaidCents, last.in_cents) : null;
      if (alive)
        setView(issuers.length > 0 ? { issuers, lastMonth, lastMonthPaidCents, shareBps } : null);
    })().catch(ignoreClosed);
    return () => {
      alive = false;
    };
  }, [range, entries, lookups, debts, coverage]);
  return view;
}

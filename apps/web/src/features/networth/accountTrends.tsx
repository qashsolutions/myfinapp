import { addDays, iso, parseDate } from "@stackd/rules/dates";
import { useLiveQuery } from "dexie-react-hooks";
import { useEffect, useState } from "react";
import { useDb } from "../../data/DbProvider.tsx";
import { ignoreClosed } from "../../data/db.ts";
import { netWorthHistory } from "../../engine/bridge.ts";
import { compareText } from "../../lib/order.ts";
import type { WorthRow } from "./useNetWorth.ts";

export interface AccountTrend {
  /** The balance on each of the last 9 weeks' days (oldest first); null before any data. */
  points: Array<number | null>;
  /** Today's balance − the one 4 weeks ago, when both are known. */
  monthChange: number | null;
  /** The newest day this account heard anything: its last entry or balance point. */
  updated: string | null;
}

/** 9 points a week apart, ending today. */
export function trendDates(today: string): string[] {
  const end = parseDate(today);
  return Array.from({ length: 9 }, (_, i) => iso(addDays(end, (i - 8) * 7)));
}

/**
 * Each account's last two months, a point a week (owner, December 5, 2026, after Monarch's
 * account rows): `networth.history` over that one account, so the line is the same rebuild as
 * the net worth chart; and the day it last heard anything, for "Updated …".
 */
export function useAccountTrends(rows: WorthRow[], today: string): Map<string, AccountTrend> {
  const { db } = useDb();
  const anchors = useLiveQuery(() => db.balance_anchors.toArray(), [db]);
  const entries = useLiveQuery(() => db.entries.toArray(), [db]);
  const [trends, setTrends] = useState<Map<string, AccountTrend>>(new Map());
  const ids = rows
    .filter((r) => r.source === "account" && r.refId)
    .map((r) => r.refId as string)
    .join("|");
  useEffect(() => {
    if (!anchors || !entries) return;
    let alive = true;
    void (async () => {
      const dates = trendDates(today);
      const out = new Map<string, AccountTrend>();
      for (const id of ids ? ids.split("|") : []) {
        const own = entries.filter((e) => e.account_id === id);
        const marks = anchors.filter((a) => a.account_id === id);
        const result = await netWorthHistory(
          dates,
          [
            {
              id,
              anchors: marks.map((a) => ({ as_of: a.as_of, balance_cents: a.balance_cents })),
              entries: own.map((e) => ({
                date: e.date,
                amount_cents: e.amount_cents,
                direction: e.direction,
              })),
            },
          ],
          [],
        );
        const points = result.points.map((p) => p.net_cents);
        const now = points.at(-1) ?? null;
        const before = points.at(-5) ?? null;
        const days = [...own.map((e) => e.date), ...marks.map((a) => a.as_of)]
          .filter((d) => compareText(d, today) <= 0)
          .sort(compareText);
        out.set(id, {
          points,
          monthChange: now !== null && before !== null ? now - before : null,
          updated: days.at(-1) ?? null,
        });
      }
      if (alive) setTrends(out);
    })().catch(ignoreClosed);
    return () => {
      alive = false;
    };
  }, [anchors, entries, ids, today]);
  return trends;
}

/** A tiny line of an account's last two months; flat when nothing changed. */
export function Sparkline({ points, label }: { points: Array<number | null>; label: string }) {
  const known = points.filter((p): p is number => p !== null);
  if (known.length < 2) return null;
  const W = 72;
  const H = 22;
  const lo = Math.min(...known);
  const hi = Math.max(...known);
  const span = hi - lo || 1;
  const step = W / (points.length - 1);
  const coords = points
    .map((p, i) =>
      p === null
        ? null
        : `${(i * step).toFixed(1)},${(H - 2 - ((p - lo) / span) * (H - 4)).toFixed(1)}`,
    )
    .filter((c): c is string => c !== null);
  return (
    <svg
      className="spark"
      width={W}
      height={H}
      viewBox={`0 0 ${W} ${H}`}
      role="img"
      aria-label={label}
    >
      <polyline className="spark__line" points={coords.join(" ")} />
    </svg>
  );
}

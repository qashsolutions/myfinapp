import { useEffect, useMemo, useState } from "react";
import type { Category } from "../../data/db.ts";
import { type MonthTotals, ratioBps } from "../../engine/bridge.ts";
import { formatCents } from "../../lib/format.ts";
import { roomWhatIfLink } from "../fixed/room.ts";
import { buildPeriodView } from "../four/periodView.ts";
import { keptOf } from "../money/kept.ts";
import { buildFlow, type Flow, topSpend, trimTarget } from "./flow.ts";
import { buildLevels, type Levels } from "./levels.ts";

export interface FlowView {
  flow: Flow;
  /** The three-column view for a wide card. */
  levels: Levels | null;
  /** Each three-column node's share of the month's total, in bps from the engine. */
  shares: ReadonlyMap<string, number>;
  /** The tiles: In, Out, Kept, and Kept ÷ In in bps (null with nothing in). */
  tiles: { inCents: number; outCents: number; keptCents: number; rateBps: number | null };
  /** One word of value first, then a short line (owner, October 25, 2026). */
  word: string;
  line: string;
  /**
   * Things to do about it in one tap (owner, December 5, 2026), most useful first: sort what has
   * no category when that's a big band, then try spending less on the biggest want.
   */
  acts: { text: string; to: string }[];
}

/**
 * The flow and what it says: more out than in leads ("Over"); otherwise how much of each dollar
 * in goes to the biggest spending category ("50¢"), from the engine's ratio. The try opens What
 * if's Spend less on the biggest want, with What if's own suggested amount.
 */
export function useFlow(
  totals: MonthTotals | null,
  categories: Map<string, Category> | undefined,
): FlowView | null {
  const flow = totals && categories ? buildFlow(totals, categories) : null;
  const levels = useMemo(() => {
    if (!totals || !categories) return null;
    try {
      return buildLevels(buildPeriodView({ totals, entries: null, categories }), categories);
    } catch {
      return null; // a view the engine can't work out is left off, never thrown
    }
  }, [totals, categories]);
  const [shares, setShares] = useState<ReadonlyMap<string, number>>(new Map());
  const [rate, setRate] = useState<number | null>(null);
  const keptCents = totals ? keptOf(totals) : 0;
  const inCents = totals?.in_cents ?? 0;
  useEffect(() => {
    let alive = true;
    void (async () => {
      const out = new Map<string, number>();
      if (levels)
        for (const n of levels.columns.flat()) {
          const bps = await ratioBps(n.cents, levels.total).catch(() => null);
          if (bps !== null) out.set(n.key, bps);
        }
      // A share the engine can't work out (amounts past its limit) is left off, never thrown.
      const r = inCents > 0 ? await ratioBps(keptCents, inCents).catch(() => null) : null;
      if (alive) {
        setShares(out);
        setRate(r);
      }
    })();
    return () => {
      alive = false;
    };
  }, [levels, keptCents, inCents]);
  const top = flow ? topSpend(flow) : null;
  const [bps, setBps] = useState<number | null>(null);
  const topCents = top?.cents ?? 0;
  useEffect(() => {
    let alive = true;
    if (topCents <= 0 || inCents <= 0) {
      setBps(null);
      return;
    }
    void ratioBps(topCents, inCents)
      .catch(() => null)
      .then((v) => {
        if (alive) setBps(v);
      });
    return () => {
      alive = false;
    };
  }, [topCents, inCents]);
  if (!flow || !totals) return null;
  const extra = {
    levels,
    shares,
    tiles: { inCents: totals.in_cents, outCents: totals.out_cents, keptCents, rateBps: rate },
  };
  const trim = trimTarget(flow);
  const acts: { text: string; to: string }[] = [];
  // Uncategorized drawn as its own band (one of the biggest five) skews every other share.
  if (flow.uses.some((n) => n.key === "cat:none"))
    acts.push({ text: "Sort what has no category", to: "/review" });
  if (trim?.categoryId)
    acts.push({
      text: `Try spending less on ${trim.label}`,
      to: roomWhatIfLink(trim.categoryId, trim.cents),
    });
  if (flow.overCents > 0)
    return {
      ...extra,
      flow,
      word: "Over",
      line: `${formatCents(flow.overCents)} more went out than came in.`,
      acts,
    };
  if (!top) return { ...extra, flow, word: "Saved", line: "Nothing spent yet this month.", acts };
  // One word first (insights rule: a single word): the share, then where it goes.
  if (bps === null)
    return {
      ...extra,
      flow,
      word: "Flow",
      line: `${formatCents(top.cents)} went to ${top.label}.`,
      acts,
    };
  return {
    ...extra,
    flow,
    word: `${Math.round(bps / 100)}¢`,
    line: `of each dollar goes to ${top.label}.`,
    acts,
  };
}

import { useEffect, useState } from "react";
import type { Category } from "../../data/db.ts";
import { type MonthTotals, ratioBps } from "../../engine/bridge.ts";
import { formatCents } from "../../lib/format.ts";
import { roomWhatIfLink } from "../fixed/room.ts";
import { buildFlow, type Flow, topSpend, trimTarget } from "./flow.ts";

export interface FlowView {
  flow: Flow;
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
  const top = flow ? topSpend(flow) : null;
  const [bps, setBps] = useState<number | null>(null);
  const topCents = top?.cents ?? 0;
  const inCents = flow?.inCents ?? 0;
  useEffect(() => {
    let alive = true;
    if (topCents <= 0 || inCents <= 0) {
      setBps(null);
      return;
    }
    void ratioBps(topCents, inCents).then((v) => {
      if (alive) setBps(v);
    });
    return () => {
      alive = false;
    };
  }, [topCents, inCents]);
  if (!flow) return null;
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
      flow,
      word: "Over",
      line: `${formatCents(flow.overCents)} more went out than came in.`,
      acts,
    };
  if (!top) return { flow, word: "Saved", line: "Nothing spent yet this month.", acts };
  // One word first (insights rule: a single word): the share, then where it goes.
  if (bps === null)
    return { flow, word: "Flow", line: `${formatCents(top.cents)} went to ${top.label}.`, acts };
  return {
    flow,
    word: `${Math.round(bps / 100)}¢`,
    line: `of each dollar goes to ${top.label}.`,
    acts,
  };
}

/**
 * Your four (owner decisions, December 14–15, 2026): a period's money out in four parts, as a
 * share of the pay assigned to the period, against the person's own ranges. The parts themselves
 * come from the one calculation (`periodView.ts`): Fixed = needs plus Debt payoff; Savings = the
 * saving categories; Investing; Guilt-free = the wants. Moves into savings accounts and jar
 * deposits are shown apart, never inside a part.
 */
export type PartId = "fixed" | "savings" | "investing" | "guilt";

export const PARTS: ReadonlyArray<{ id: PartId; label: string }> = [
  { id: "fixed", label: "Fixed" },
  { id: "savings", label: "Savings" },
  { id: "investing", label: "Investing" },
  { id: "guilt", label: "Guilt-free" },
];

/** A range in basis points; low equal to high is one number. */
export interface Range {
  low: number;
  high: number;
}
export type Targets = Record<PartId, Range>;

export const TARGETS_KEY = "four.targets";

/** Starting ranges (owner, December 14–15, 2026: savings 10%); the person changes them under Adjust. */
export const DEFAULT_TARGETS: Targets = {
  fixed: { low: 5000, high: 6000 },
  savings: { low: 1000, high: 1000 },
  investing: { low: 1500, high: 1500 },
  guilt: { low: 2000, high: 3000 },
};

/** A stored value made whole: anything missing or out of shape falls back to the default. */
export function readTargets(raw: unknown): Targets {
  const out = { ...DEFAULT_TARGETS };
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  for (const { id } of PARTS) {
    const r = (raw as Record<string, unknown>)[id] as Partial<Range> | undefined;
    if (
      r &&
      Number.isInteger(r.low) &&
      Number.isInteger(r.high) &&
      (r.low as number) >= 0 &&
      (r.low as number) <= (r.high as number) &&
      (r.high as number) <= 10000
    )
      out[id] = { low: r.low as number, high: r.high as number };
  }
  return out;
}

/** "55" or "50–60" from whole-percent boxes; null with the reason when it can't be a range. */
export function rangeFromText(
  low: string,
  high: string,
): { range: Range } | { error: "number" | "order" } {
  const whole = (t: string) => (/^\d{1,3}$/.test(t.trim()) ? Number(t.trim()) : Number.NaN);
  const lo = whole(low);
  const hi = high.trim() === "" ? lo : whole(high);
  if (Number.isNaN(lo) || Number.isNaN(hi) || lo > 100 || hi > 100) return { error: "number" };
  if (lo > hi) return { error: "order" };
  return { range: { low: lo * 100, high: hi * 100 } };
}

export function rangeText(r: Range): string {
  const lo = Math.round(r.low / 100);
  const hi = Math.round(r.high / 100);
  return lo === hi ? `${lo}%` : `${lo}–${hi}%`;
}

/** A part's colour, in `wordTone`'s words: green, amber, red, or none. */
export type PartTone = "good" | "warn" | "bad" | "plain";

/**
 * The owner's colours for your four (December 15, 2026), from the person's own ranges: Fixed
 * below its range green, inside it (both ends counted) amber, above it red; Savings and Investing
 * below their low amber, at or above it green; Guilt-free red only when the money left for fun
 * (`leftCents`: take-home less all four and what isn't sorted) is below $0. No share, no colour.
 */
export function partTone(
  id: PartId,
  shareBps: number | null,
  range: Range,
  leftCents: number | null,
): PartTone {
  if (id === "guilt") return leftCents !== null && leftCents < 0 ? "bad" : "plain";
  if (shareBps === null) return "plain";
  if (id === "fixed")
    return shareBps < range.low ? "good" : shareBps <= range.high ? "warn" : "bad";
  return shareBps < range.low ? "warn" : "good";
}

/**
 * A share as the person reads it (owner, December 15, 2026: "show one decimal"): whole percents
 * when the share is whole, else one decimal, rounded to the nearest tenth unless that would put
 * it on the other side of one of the person's boundaries, so 60.01% reads "60.1%" (red, past
 * 60%) and 49.99% "49.9%" (green, under 50%). Display arithmetic only, on the engine's bps.
 */
export function shareText(id: PartId, bps: number, range: Range): string {
  if (bps < 0) return `-${shareText(id, -bps, range)}`;
  if (bps % 100 === 0) return `${bps / 100}%`;
  const low = Math.floor(bps / 10);
  const high = low + 1;
  const near = bps - low * 10 >= 5 ? high : low;
  const tone = (b: number) => partTone(id, b, range, null);
  const pick = tone(near * 10) === tone(bps) ? near : near === low ? high : low;
  const whole = Math.floor(pick / 10);
  const tenth = pick % 10;
  return tenth === 0 ? `${whole}%` : `${whole}.${tenth}%`;
}

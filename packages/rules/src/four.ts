/** Port of stackd_rules/four.py: Your four, the one calculation (December 15, 2026). */

import { iso, parseDate } from "./dates.ts";
import { RuleError } from "./errors.ts";
import { assertInt, ratioBps, safeNumber } from "./money.ts";
import { compareText } from "./text.ts";

const PARTS = ["fixed", "savings", "investing", "guilt", "unsorted"] as const;
type Part = (typeof PARTS)[number];
const TARGET_PARTS = ["fixed", "savings", "investing", "guilt"] as const;
type Range = { low: number; high: number };
type Tone = "good" | "warn" | "bad" | "plain";

function obj(raw: unknown, code: string): Record<string, unknown> {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) throw new RuleError(code);
  return raw as Record<string, unknown>;
}

function list(raw: unknown, code: string): unknown[] {
  if (!Array.isArray(raw)) throw new RuleError(code);
  return raw;
}

function idOrNull(raw: unknown, code: string): string | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw !== "string") throw new RuleError(code);
  return raw;
}

const isPart = (v: unknown): v is Part => typeof v === "string" && PARTS.includes(v as Part);

function readTargets(raw: unknown): Record<string, Range> {
  const r = obj(raw, "invalid_targets");
  const out: Record<string, Range> = {};
  for (const part of TARGET_PARTS) {
    const rng = obj(r[part], "invalid_targets");
    const low = assertInt(rng.low, "invalid_targets");
    const high = assertInt(rng.high, "invalid_targets");
    if (low < 0 || low > high) throw new RuleError("invalid_targets");
    out[part] = { low, high };
  }
  return out;
}

function partsOf(raw: unknown): Map<string, Part> {
  const out = new Map<string, Part>();
  for (const item of list(raw, "invalid_categories")) {
    const c = obj(item, "invalid_categories");
    if (typeof c.id !== "string") throw new RuleError("invalid_categories");
    if (!isPart(c.part)) throw new RuleError("invalid_part");
    out.set(c.id, c.part);
  }
  return out;
}

function bool(raw: unknown): boolean {
  if (raw === null || raw === undefined) return false;
  if (typeof raw !== "boolean") throw new RuleError("invalid_entries");
  return raw;
}

function tone(
  part: Part,
  share: number | null,
  rng: Range | undefined,
  funLeft: number | null,
): Tone {
  if (part === "guilt") return funLeft !== null && funLeft < 0 ? "bad" : "plain";
  if (part === "unsorted" || share === null || rng === undefined) return "plain";
  if (part === "fixed") return share < rng.low ? "good" : share <= rng.high ? "warn" : "bad";
  return share < rng.low ? "warn" : "good";
}

function tenths(part: Part, bps: number | null, rng: Range | undefined): number | null {
  if (bps === null) return null;
  if (bps < 0) return -(tenths(part, -bps, rng) as number);
  const low = Number(BigInt(bps) / 10n);
  const high = low + 1;
  const near = bps - low * 10 >= 5 ? high : low;
  if (tone(part, near * 10, rng, null) === tone(part, bps, rng, null)) return near;
  return near === low ? high : low;
}

interface CategoryLine {
  id: string | null;
  cents: number;
  entry_cents: number | null;
  entry_ids: string[];
}

interface PartLine {
  id: Part;
  cents: number;
  share_bps: number | null;
  share_tenths: number | null;
  tone: Tone;
  categories: CategoryLine[];
}

interface PeriodSlice {
  start: string;
  end: string;
  in_cents: number;
  out_cents: number;
}

export interface Mismatch {
  what: string;
  parent: number;
  children: number;
}

export interface FourView {
  start: string;
  end: string;
  in_cents: number;
  income_cents: number;
  unsorted_in_cents: number;
  unsorted_in_ids: string[];
  out_cents: number;
  left_cents: number;
  saved_cents: number;
  kept_cents: number;
  refund_cents: number;
  moved_to_savings_cents: number;
  jar_cents: number;
  fun_left_cents: number | null;
  parts: PartLine[];
  periods: PeriodSlice[] | null;
  mismatches: Mismatch[];
}

const sum = (values: Iterable<number>): bigint => {
  let s = 0n;
  for (const v of values) s += BigInt(v);
  return s;
};

export function view(
  start: unknown,
  end: unknown,
  totals: unknown,
  categories: unknown,
  targets: unknown,
  entries: unknown = null,
  payRows: unknown = null,
  jarCents: unknown = null,
  periods: unknown = null,
): FourView {
  const first = iso(parseDate(start));
  const last = iso(parseDate(end));
  if (compareText(last, first) < 0) throw new RuleError("invalid_range");
  const t = obj(totals, "invalid_totals");
  const inCents = assertInt(t.in_cents, "invalid_totals");
  const outCents = assertInt(t.out_cents, "invalid_totals");
  const savedCents = assertInt(t.saved_cents, "invalid_totals");
  const keptCents = assertInt(t.kept_cents, "invalid_totals");
  const byCategory = list(t.by_category, "invalid_totals").map((raw) => {
    const r = obj(raw, "invalid_totals");
    return {
      id: idOrNull(r.category_id, "invalid_totals"),
      cents: assertInt(r.out_cents, "invalid_totals"),
    };
  });
  const partOf = partsOf(categories);
  const goals = readTargets(targets);
  const jar =
    jarCents === null || jarCents === undefined ? 0 : assertInt(jarCents, "invalid_amount");

  const pay = new Set<string>();
  for (const raw of list(payRows ?? [], "invalid_pay_rows")) {
    const r = obj(raw, "invalid_pay_rows");
    pay.add(`${iso(parseDate(r.date))}:${assertInt(r.amount_cents, "invalid_amount")}`);
  }

  let slices: PeriodSlice[] | null = null;
  if (periods !== null && periods !== undefined)
    slices = list(periods, "invalid_periods").map((raw) => {
      const p = obj(raw, "invalid_periods");
      return {
        start: iso(parseDate(p.start)),
        end: iso(parseDate(p.end)),
        in_cents: assertInt(p.in_cents, "invalid_periods"),
        out_cents: assertInt(p.out_cents, "invalid_periods"),
      };
    });

  // Each category's entries, signed as the totals sign them: out adds, a refund (money in with
  // a spending category) takes away; transfers and income are never spending.
  const byEntries = new Map<string | null, { cents: bigint; ids: string[] }>();
  let moved = 0n;
  let unsortedIn = 0n;
  const unsortedInIds: string[] = [];
  const hasEntries = entries !== null && entries !== undefined;
  for (const raw of list(entries ?? [], "invalid_entries")) {
    const e = obj(raw, "invalid_entries");
    if (typeof e.id !== "string") throw new RuleError("invalid_entries");
    const day = iso(parseDate(e.date));
    const countDate = e.count_date === null || e.count_date === undefined ? null : e.count_date;
    const countsOn = countDate === null ? day : iso(parseDate(countDate));
    const cents = assertInt(e.amount_cents, "invalid_amount");
    const direction = e.direction;
    if (direction !== "in" && direction !== "out") throw new RuleError("invalid_direction");
    const categoryId = idOrNull(e.category_id, "invalid_entries");
    const accountType = idOrNull(e.account_type, "invalid_entries");
    if (compareText(countsOn, first) < 0 || compareText(countsOn, last) > 0) continue;
    if (bool(e.is_transfer)) {
      if (direction === "in" && accountType === "savings") moved += BigInt(cents);
      continue;
    }
    if (direction === "in" && e.category_kind !== "expense") {
      const isPay = countDate !== null || pay.has(`${day}:${cents}`);
      if (!categoryId && accountType !== "credit_card" && !isPay) {
        unsortedIn += BigInt(cents);
        unsortedInIds.push(e.id);
      }
      continue;
    }
    const row = byEntries.get(categoryId) ?? { cents: 0n, ids: [] };
    row.cents += direction === "out" ? BigInt(cents) : -BigInt(cents);
    row.ids.push(e.id);
    byEntries.set(categoryId, row);
  }

  const lines = new Map<Part, CategoryLine[]>(PARTS.map((p) => [p, []]));
  const placeOf = (id: string | null): Part =>
    id === null ? "unsorted" : (partOf.get(id) ?? "unsorted");
  const seen = new Set<string | null>();
  for (const r of byCategory) {
    seen.add(r.id);
    const found = byEntries.get(r.id);
    (lines.get(placeOf(r.id)) as CategoryLine[]).push({
      id: r.id,
      cents: r.cents,
      entry_cents: hasEntries ? (found ? safeNumber(found.cents) : 0) : null,
      entry_ids: found ? [...found.ids] : [],
    });
  }
  // A category with entries the totals left out still shows, so the check can name it.
  if (hasEntries)
    for (const [id, row] of byEntries) {
      if (seen.has(id)) continue;
      (lines.get(placeOf(id)) as CategoryLine[]).push({
        id,
        cents: 0,
        entry_cents: safeNumber(row.cents),
        entry_ids: [...row.ids],
      });
    }

  const income = safeNumber(BigInt(inCents) - unsortedIn);
  const base = income > 0 ? income : null;
  const partCents = new Map<Part, number>(
    PARTS.map((p) => [p, safeNumber(sum((lines.get(p) ?? []).map((c) => c.cents)))]),
  );
  const funLeft =
    base === null
      ? null
      : safeNumber(BigInt(income) - sum(PARTS.map((p) => partCents.get(p) ?? 0)));
  const parts: PartLine[] = PARTS.map((p) => {
    const cents = partCents.get(p) ?? 0;
    const cats = [...(lines.get(p) ?? [])].sort((a, b) =>
      a.cents === b.cents ? compareText(a.id ?? "", b.id ?? "") : b.cents > a.cents ? 1 : -1,
    );
    const share = base === null ? null : ratioBps(cents, base);
    const rng = goals[p];
    return {
      id: p,
      cents,
      share_bps: share,
      share_tenths: tenths(p, share, rng),
      tone: tone(p, share, rng, funLeft),
      categories: cats,
    };
  });
  const out: FourView = {
    start: first,
    end: last,
    in_cents: inCents,
    income_cents: income,
    unsorted_in_cents: safeNumber(unsortedIn),
    unsorted_in_ids: unsortedInIds,
    out_cents: outCents,
    left_cents: safeNumber(BigInt(inCents) - BigInt(outCents)),
    saved_cents: savedCents,
    kept_cents: keptCents,
    refund_cents: safeNumber(-sum(byCategory.filter((r) => r.cents < 0).map((r) => r.cents))),
    moved_to_savings_cents: safeNumber(moved),
    jar_cents: jar,
    fun_left_cents: funLeft,
    parts,
    periods: slices,
    mismatches: [],
  };
  out.mismatches = reconcile(out);
  return out;
}

/** Every parent whose children don't add up, in a fixed order (invariant 147). */
export function reconcile(raw: unknown): Mismatch[] {
  const v = obj(raw, "invalid_view");
  const num = (x: unknown) => assertInt(x, "invalid_view");
  const out: Mismatch[] = [];
  const check = (what: string, parent: number | bigint, children: number | bigint) => {
    if (BigInt(parent) !== BigInt(children))
      out.push({
        what,
        parent: safeNumber(BigInt(parent)),
        children: safeNumber(BigInt(children)),
      });
  };
  const inCents = num(v.in_cents);
  const outCents = num(v.out_cents);
  const left = num(v.left_cents);
  const saved = num(v.saved_cents);
  const parts = list(v.parts, "invalid_view").map((item) => {
    const p = obj(item, "invalid_view");
    if (!isPart(p.id)) throw new RuleError("invalid_part");
    const cats = list(p.categories, "invalid_view").map((c0) => {
      const c = obj(c0, "invalid_view");
      const entry = c.entry_cents;
      return {
        id: idOrNull(c.id, "invalid_view"),
        cents: num(c.cents),
        entry: entry === null || entry === undefined ? null : num(entry),
      };
    });
    return { id: p.id, cents: num(p.cents), cats };
  });
  const part = (id: Part) => parts.find((p) => p.id === id)?.cents ?? 0;

  check(
    "In = income + money in to sort",
    inCents,
    BigInt(num(v.income_cents)) + BigInt(num(v.unsorted_in_cents)),
  );
  check("In = Out + Left", inCents, BigInt(outCents) + BigInt(left));
  check("Kept = Left + Saved", num(v.kept_cents), BigInt(left) + BigInt(saved));
  check("Saved = Savings + Investing", saved, BigInt(part("savings")) + BigInt(part("investing")));
  check("Out = four parts + Not sorted", outCents, sum(parts.map((p) => p.cents)));
  for (const p of parts) {
    check(`${p.id} = its categories`, p.cents, sum(p.cats.map((c) => c.cents)));
    for (const c of p.cats)
      if (c.entry !== null)
        check(`${c.id === null ? "none" : c.id} = its entries`, c.cents, c.entry);
  }
  const periods = v.periods;
  if (periods !== null && periods !== undefined) {
    const rows = list(periods, "invalid_view").map((p) => obj(p, "invalid_view"));
    if (rows.length > 0) {
      check("month In = its pay periods", inCents, sum(rows.map((p) => num(p.in_cents))));
      check("month Out = its pay periods", outCents, sum(rows.map((p) => num(p.out_cents))));
    }
  }
  return out;
}

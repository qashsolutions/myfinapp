import type { PlanChange } from "../../engine/bridge.ts";

/**
 * Build your own in the app (owner, December 2, 2026; the website's tool with the person's own
 * numbers): the changes they put in their plan, kept in `settings` `whatif.plan` (synced like
 * other settings) and read back carefully.
 */
export const PLAN_SETTING = "whatif.plan";

export type BlockKind =
  | "spend_less"
  | "cancel"
  | "raise"
  | "debt_extra"
  | "save_more"
  | "lump"
  | "windfall";

/** The changes to drag in, in the order the palette shows them. */
export const BLOCKS: { kind: BlockKind; label: string; hint: string; cents: number }[] = [
  { kind: "spend_less", label: "Spend less", hint: "a month", cents: 10000 },
  { kind: "cancel", label: "Cancel a subscription", hint: "a month", cents: 1500 },
  { kind: "raise", label: "A raise", hint: "a month, after tax", cents: 20000 },
  { kind: "debt_extra", label: "More on debts", hint: "a month", cents: 10000 },
  { kind: "save_more", label: "Save more", hint: "a month", cents: 5000 },
  { kind: "lump", label: "Savings on debt", hint: "once, from savings", cents: 100000 },
  { kind: "windfall", label: "A windfall on debt", hint: "once, a bonus or refund", cents: 100000 },
];

export const MAX_BLOCKS = 12;
/** How far the picture looks, in years; the person picks any whole number in between. */
export const YEARS_MIN = 1;
export const YEARS_MAX = 40;

export interface Block {
  id: string;
  kind: BlockKind;
  cents: number;
}

export interface PlanSetting {
  blocks: Block[];
  years: number;
  freed_to: "debts" | "savings";
  /** The person's own numbers in place of the ones read from their data, when they set them. */
  savings_cents: number | null;
  save_cents: number | null;
}

export const EMPTY_PLAN: PlanSetting = {
  blocks: [],
  years: 5,
  freed_to: "debts",
  savings_cents: null,
  save_cents: null,
};

const KINDS = new Set<string>(BLOCKS.map((b) => b.kind));
const isCents = (v: unknown): v is number =>
  typeof v === "number" && Number.isSafeInteger(v) && v >= 0;

/** A saved plan read safely: unknown blocks dropped, sizes capped, bad numbers reset. */
export function readPlan(value: unknown): PlanSetting {
  if (!value || typeof value !== "object" || Array.isArray(value)) return { ...EMPTY_PLAN };
  const v = value as Record<string, unknown>;
  const blocks = Array.isArray(v.blocks)
    ? v.blocks
        .filter(
          (b): b is Block =>
            !!b &&
            typeof b === "object" &&
            typeof (b as Block).id === "string" &&
            KINDS.has((b as Block).kind) &&
            isCents((b as Block).cents),
        )
        .slice(0, MAX_BLOCKS)
        .map((b) => ({ id: b.id, kind: b.kind, cents: b.cents }))
    : [];
  const years =
    typeof v.years === "number" &&
    Number.isInteger(v.years) &&
    v.years >= YEARS_MIN &&
    v.years <= YEARS_MAX
      ? v.years
      : EMPTY_PLAN.years;
  return {
    blocks,
    years,
    freed_to: v.freed_to === "savings" ? "savings" : "debts",
    savings_cents: isCents(v.savings_cents) ? v.savings_cents : null,
    save_cents: isCents(v.save_cents) ? v.save_cents : null,
  };
}

/** The plan's blocks as the rule's changes, in the person's order. */
export function toChanges(blocks: Block[]): PlanChange[] {
  return blocks.map((b) =>
    b.kind === "windfall"
      ? { kind: "lump", amount_cents: b.cents, from_savings: false }
      : b.kind === "lump"
        ? { kind: "lump", amount_cents: b.cents, from_savings: true }
        : { kind: b.kind, amount_cents: b.cents },
  );
}

const FIRST = { kind: "spend_less" as const, label: "Spend less", hint: "a month", cents: 10000 };

export function blockInfo(kind: BlockKind): (typeof BLOCKS)[number] {
  return BLOCKS.find((b) => b.kind === kind) ?? FIRST;
}

export function moveBlock(blocks: Block[], from: number, to: number): Block[] {
  if (from === to || from < 0 || to < 0 || from >= blocks.length || to >= blocks.length)
    return blocks;
  const next = blocks.slice();
  const [b] = next.splice(from, 1);
  if (b) next.splice(to, 0, b);
  return next;
}

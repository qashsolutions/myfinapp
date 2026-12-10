import { iso, parseDate } from "@stackd/rules/dates";
import { useLiveQuery } from "dexie-react-hooks";
import { useDb } from "../../data/DbProvider.tsx";
import type { Account, Debt, NetWorthItem, StackdDb } from "../../data/db.ts";
import { compareText } from "../../lib/order.ts";
import { readCheckinState } from "../goals/checkin.ts";
import { debtGroupOf } from "../networth/useNetWorth.ts";

/**
 * "Anything missing?" (owner request, December 9, 2026; spec of the same name): people may not
 * have added or linked every card, account or thing they own. Qash asks once per kind, and
 * remembers the answer in `settings` `accounts.check` (synced like other settings). Nothing is
 * sent, pushed or emailed: the question only shows on its screen, in the goal check-in and as
 * one row in Connections.
 */

export const ACCOUNTS_CHECK_PATH = "/accounts-check";
export const ACCOUNTS_CHECK_SETTING = "accounts.check";

export type CheckKind =
  | "checking"
  | "savings"
  | "credit_card"
  | "investments"
  | "retirement"
  | "home_car_loan"
  | "other_loans"
  | "things_owned";

/** How "Type its balance" adds one: an account in Accounts, or a Net worth item of a group. */
export type TypeIn =
  | { to: "account"; type: "checking" | "savings" | "credit_card" }
  | { to: "worth"; kind: "asset" | "debt"; group: string };

export interface KindInfo {
  id: CheckKind;
  label: string;
  /** Linking reads it today (checking, savings and cards; loans and investments wait on Plaid). */
  linkable: boolean;
  /** A statement or document can bring it in (not a home or car you own). */
  statement: boolean;
  typeIn: TypeIn;
}

/** The fixed list, in the order asked. */
export const CHECK_KINDS: readonly KindInfo[] = [
  {
    id: "checking",
    label: "Checking or debit",
    linkable: true,
    statement: true,
    typeIn: { to: "account", type: "checking" },
  },
  {
    id: "savings",
    label: "Savings",
    linkable: true,
    statement: true,
    typeIn: { to: "account", type: "savings" },
  },
  {
    id: "credit_card",
    label: "Credit card",
    linkable: true,
    statement: true,
    typeIn: { to: "account", type: "credit_card" },
  },
  {
    id: "investments",
    label: "Investments",
    linkable: false,
    statement: true,
    typeIn: { to: "worth", kind: "asset", group: "investments" },
  },
  {
    id: "retirement",
    label: "Retirement",
    linkable: false,
    statement: true,
    typeIn: { to: "worth", kind: "asset", group: "retirement" },
  },
  {
    id: "home_car_loan",
    label: "Home or car loan",
    linkable: false,
    statement: true,
    typeIn: { to: "worth", kind: "debt", group: "mortgage" },
  },
  {
    id: "other_loans",
    label: "Other loans",
    linkable: false,
    statement: true,
    typeIn: { to: "worth", kind: "debt", group: "personal_loan" },
  },
  {
    id: "things_owned",
    label: "Home, car or other things you own",
    linkable: false,
    statement: false,
    typeIn: { to: "worth", kind: "asset", group: "property" },
  },
];

const KIND_IDS: ReadonlySet<string> = new Set(CHECK_KINDS.map((k) => k.id));

/**
 * Detection, one rule (spec "Anything missing?"): a Net worth group says which kind it is.
 * Hand-added and linked Net worth items use their group; Debt payoff debts use `debtGroupOf`
 * (the person's pick, a linked loan's kind, else words in the name), and a debt the person
 * called a card is a card. Accounts go by their type (linked ones too); a Cash account is
 * none of these. "Cash & checking" counts as checking.
 */
export const GROUP_KIND: Readonly<Record<string, CheckKind>> = {
  cash: "checking",
  savings: "savings",
  investments: "investments",
  retirement: "retirement",
  property: "things_owned",
  vehicle: "things_owned",
  other_asset: "things_owned",
  card: "credit_card",
  mortgage: "home_car_loan",
  auto_loan: "home_car_loan",
  student_loan: "other_loans",
  personal_loan: "other_loans",
  other_debt: "other_loans",
};

export interface CheckFacts {
  accounts: Account[];
  debts: Debt[];
  items: NetWorthItem[];
}

/** The kinds the person already has on this device. */
export function detectKinds(facts: CheckFacts): Set<CheckKind> {
  const found = new Set<CheckKind>();
  for (const a of facts.accounts) {
    if (a.type === "checking") found.add("checking");
    else if (a.type === "savings") found.add("savings");
    else if (a.type === "credit_card") found.add("credit_card");
  }
  for (const d of facts.debts) {
    if (d.kind === "card") {
      found.add("credit_card");
      continue;
    }
    const picked = facts.items.find((i) => i.source === "debt" && i.ref_id === d.id);
    const kind = GROUP_KIND[debtGroupOf(d, picked)];
    if (kind) found.add(kind);
  }
  for (const i of facts.items) {
    if (i.source !== "manual") continue;
    const kind = GROUP_KIND[i.group];
    if (kind) found.add(kind);
  }
  return found;
}

export type AnswerValue = "none" | "later" | "added";
export interface Answer {
  value: AnswerValue;
  /** The day it was given (the person's local date). */
  at: string;
}
export type Answers = Partial<Record<CheckKind, Answer>>;

function validDate(v: unknown): string | null {
  if (typeof v !== "string") return null;
  try {
    return iso(parseDate(v)) === v ? v : null;
  } catch {
    return null;
  }
}

/** Saved answers, healed: unknown kinds, values or dates are dropped (asked again). */
export function readAnswers(raw: unknown): Answers {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return {};
  const out: Answers = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (!KIND_IDS.has(k) || typeof v !== "object" || v === null) continue;
    const r = v as Record<string, unknown>;
    const at = validDate(r.at);
    if ((r.value === "none" || r.value === "later" || r.value === "added") && at)
      out[k as CheckKind] = { value: r.value, at };
  }
  return out;
}

/**
 * - added: found on this device (shown as Added ✓, no question).
 * - none: "I don't have one"; never asked again until they change it.
 * - later: "Not now", still resting.
 * - ask: no answer; a "Not now" from before this check-in period (never the same day); or a
 *   saved "added" whose data is gone (a removed account asks again).
 */
export type KindStatus = "added" | "none" | "later" | "ask";

export function kindStatus(
  kind: CheckKind,
  detected: ReadonlySet<CheckKind>,
  answers: Answers,
  periodStart: string | null,
  today: string,
): KindStatus {
  if (detected.has(kind)) return "added";
  const a = answers[kind];
  if (a?.value === "none") return "none";
  if (a?.value === "later") {
    const due =
      periodStart !== null && compareText(a.at, periodStart) < 0 && compareText(a.at, today) < 0;
    return due ? "ask" : "later";
  }
  return "ask";
}

export interface KindRow {
  info: KindInfo;
  status: KindStatus;
}

export interface AccountsCheck {
  rows: KindRow[];
  /** Kinds to ask about now. */
  toAsk: number;
}

export async function readAccountsCheck(db: StackdDb, today: string): Promise<AccountsCheck> {
  const [accounts, debts, items, raw, checkin] = await Promise.all([
    db.accounts.toArray(),
    db.debts.toArray(),
    db.net_worth_items.toArray(),
    db.settings.get(ACCOUNTS_CHECK_SETTING),
    readCheckinState(db, today),
  ]);
  const detected = detectKinds({ accounts, debts, items });
  const answers = readAnswers(raw?.value);
  const start = checkin.period?.start ?? null;
  const rows = CHECK_KINDS.map((info) => ({
    info,
    status: kindStatus(info.id, detected, answers, start, today),
  }));
  return { rows, toAsk: rows.filter((r) => r.status === "ask").length };
}

/** The check, live; undefined while reading. */
export function useAccountsCheck(today: string): AccountsCheck | undefined {
  const { db } = useDb();
  return useLiveQuery(() => readAccountsCheck(db, today), [db, today]);
}

/** Keep an answer for one kind, or clear it (null: "Change an answer"). */
export async function saveAnswer(
  db: StackdDb,
  kind: CheckKind,
  value: AnswerValue | null,
  today: string,
): Promise<void> {
  await db.transaction("rw", db.settings, async () => {
    const answers = readAnswers((await db.settings.get(ACCOUNTS_CHECK_SETTING))?.value);
    if (value === null) delete answers[kind];
    else answers[kind] = { value, at: today };
    await db.settings.put({
      key: ACCOUNTS_CHECK_SETTING,
      value: answers,
      updated_at: new Date().toISOString(),
    });
  });
}

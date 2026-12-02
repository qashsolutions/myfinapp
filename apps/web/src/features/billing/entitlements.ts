/**
 * What the current plan allows (docs/spec.md "Plans & billing"). The server derives it from
 * `plans.yaml` and answers `GET /api/billing/entitlements`; this device keeps the last answer so
 * the caps still apply offline. Until the server has answered once, Free's limits apply.
 */

import { useEffect, useSyncExternalStore } from "react";
import { backgroundApi, failureOf } from "../../data/api.ts";
import { useSession } from "../auth/useSession.tsx";

export type PlanName = "free" | "private" | "connected" | "founding";

/**
 * Where this account stands (owner decision, October 14, 2026: trials, no lasting Free plan).
 * choose: pick a trial · trial: on it until `trial_ends_at` (a card is asked for from
 * `card_from`) · subscribed · lapsed: subscribe or export until `delete_at`, then deleted ·
 * paused: a payment is disputed with the bank, the plan stops until it's closed, never deleted ·
 * ended: a dispute was lost; the plan is over, no plan can be bought again on this account, and
 * the account stays open, never closed for it (owner decision, October 25, 2026).
 */
export interface Access {
  state: "choose" | "trial" | "subscribed" | "lapsed" | "paused" | "ended";
  plan: PlanName;
  trial_ends_at: string | null;
  /** The trial's full length in days (plans.yaml). */
  days: number | null;
  card_from: string | null;
  delete_at: string | null;
  /** choose only: this inbox already had its free trial (signing up again), so only buying is left. */
  trial_used: boolean;
  /**
   * A household of two is one plan (owner decision, October 29, 2026; invariant 54): "holder"
   * when this person's plan covers both, "covered" when the partner's does (then `subscribed`
   * with no trial clock or card ask, or the holder's end: `lapsed` / `paused` together).
   */
  shared: "holder" | "covered" | null;
  /** trial only: a tester pass the admin gave (invariant 128): no card asked. */
  pass?: boolean;
  /** lapsed while in a split-bill group: a free guest, never closed for it (`delete_at` null) until they leave their last group (November 8, 2026). */
  split_guest: boolean;
}

export interface Entitlements {
  plan: PlanName;
  /** null until the server has said (a cached answer from before trials has none). */
  access: Access | null;
  /** Jars and goals of any kind, finished ones too; a challenge membership counts as one. null = unlimited. */
  goals_active_max: number | null;
  statement_accounts_max: number | null;
  groups_create: boolean;
  groups_join_max: number | null;
  bank_links_max: number | null;
  backup: boolean;
  household: boolean;
  /** Split bills (November 8, 2026): bills a day across the groups this person runs, and people per group; 0 = a guest. */
  split_bills_per_day: number;
  split_people_max: number;
  split_invites_per_day: number;
  /** Import (November 16, 2026): files read in one go, each file's size and all of them together, in MB. */
  import_files_max: number;
  import_file_mb: number;
  import_batch_mb: number;
}

/** Free's limits, the fallback before the first server answer. A test checks them against plans.yaml. */
export const FREE_ENTITLEMENTS: Entitlements = {
  plan: "free",
  access: null,
  goals_active_max: 2,
  statement_accounts_max: 1,
  groups_create: false,
  groups_join_max: 1,
  bank_links_max: 0,
  backup: false,
  household: false,
  split_bills_per_day: 0,
  split_people_max: 0,
  split_invites_per_day: 0,
  import_files_max: 1,
  import_file_mb: 2,
  import_batch_mb: 2,
};

const PLANS = new Set<string>(["free", "private", "connected", "founding"]);

function limit(value: unknown): number | null | undefined {
  if (value === null || value === "unlimited") return null;
  if (typeof value === "number" && Number.isInteger(value) && value >= 0) return value;
  if (typeof value === "string" && /^[0-9]+$/.test(value)) return Number(value);
  return undefined;
}

function flag(value: unknown): boolean | undefined {
  if (typeof value === "boolean") return value;
  if (value === "true") return true;
  if (value === "false") return false;
  return undefined;
}

const STATES = new Set(["choose", "trial", "subscribed", "lapsed", "paused", "ended"]);
const text = (v: unknown) => (typeof v === "string" ? v : null);

function parseAccess(raw: unknown): Access | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.state !== "string" || !STATES.has(r.state)) return null;
  const plan = typeof r.plan === "string" && PLANS.has(r.plan) ? (r.plan as PlanName) : "free";
  return {
    state: r.state as Access["state"],
    plan,
    trial_ends_at: text(r.trial_ends_at),
    days: typeof r.days === "number" ? r.days : null,
    card_from: text(r.card_from),
    delete_at: text(r.delete_at),
    trial_used: r.trial_used === true,
    shared: r.shared === "holder" || r.shared === "covered" ? r.shared : null,
    split_guest: r.split_guest === true,
    pass: r.pass === true,
  };
}

/** The server's object → a typed record, or null when any field is missing or odd. */
export function parseEntitlements(raw: unknown): Entitlements | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const plan = typeof r.plan === "string" && PLANS.has(r.plan) ? (r.plan as PlanName) : null;
  const goals = limit(r.goals_active_max);
  const accounts = limit(r.statement_accounts_max);
  const join = limit(r.groups_join_max);
  const banks = limit(r.bank_links_max);
  const create = flag(r.groups_create);
  const backup = flag(r.backup);
  const household = flag(r.household);
  // A cached answer from before split bills has neither: 0, a guest, until the server says.
  const splitBills = limit(r.split_bills_per_day) ?? 0;
  const splitPeople = limit(r.split_people_max) ?? 0;
  const splitInvites = limit(r.split_invites_per_day) ?? 0;
  // A cached answer from before the import limits has none: Free's, until the server says.
  const importFiles = limit(r.import_files_max) ?? FREE_ENTITLEMENTS.import_files_max;
  const importFileMb = limit(r.import_file_mb) ?? FREE_ENTITLEMENTS.import_file_mb;
  const importBatchMb = limit(r.import_batch_mb) ?? FREE_ENTITLEMENTS.import_batch_mb;
  if (
    plan === null ||
    goals === undefined ||
    accounts === undefined ||
    join === undefined ||
    banks === undefined ||
    create === undefined ||
    backup === undefined ||
    household === undefined
  )
    return null;
  return {
    plan,
    access: parseAccess(r.access),
    goals_active_max: goals,
    statement_accounts_max: accounts,
    groups_create: create,
    groups_join_max: join,
    bank_links_max: banks,
    backup,
    household,
    split_bills_per_day: splitBills,
    split_people_max: splitPeople,
    split_invites_per_day: splitInvites,
    import_files_max: importFiles,
    import_file_mb: importFileMb,
    import_batch_mb: importBatchMb,
  };
}

interface Store {
  userId: string | null;
  value: Entitlements;
  /** True once the value came from the server (now or cached), not the Free fallback. */
  known: boolean;
  fetched: boolean;
}

const initial = (): Store => ({
  userId: null,
  value: FREE_ENTITLEMENTS,
  known: false,
  fetched: false,
});
let store: Store = initial();
let inflight: Promise<void> | null = null;
let current: object | null = null;
const listeners = new Set<() => void>();

function emit() {
  for (const l of listeners) l();
}
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
};
const snapshot = () => store;

const cacheKey = (userId: string) => `stackd.entitlements.${userId}`;

function readCache(userId: string): Entitlements | null {
  try {
    const raw = localStorage.getItem(cacheKey(userId));
    return raw ? parseEntitlements(JSON.parse(raw)) : null;
  } catch {
    return null;
  }
}

function writeCache(userId: string, value: Entitlements) {
  try {
    localStorage.setItem(cacheKey(userId), JSON.stringify(value));
  } catch {
    // private mode or full storage: the next sign-in asks the server again
  }
}

function select(userId: string) {
  if (store.userId === userId) return;
  const cached = readCache(userId);
  store = { userId, value: cached ?? FREE_ENTITLEMENTS, known: cached !== null, fetched: false };
  inflight = null;
  current = null;
  emit();
}

/** Ask the server once per sign-in (or again with `force`); keeps the last answer on failure. */
export function loadEntitlements(userId: string, force = false): Promise<void> {
  select(userId);
  if (inflight) return inflight;
  if (store.fetched && !force) return Promise.resolve();
  const token = {};
  current = token;
  const run = (async () => {
    try {
      const r = await backgroundApi.GET("/api/billing/entitlements");
      if (store.userId !== userId) return;
      const parsed = failureOf(r) ? null : parseEntitlements(r.data);
      if (parsed) {
        writeCache(userId, parsed);
        store = { ...store, value: parsed, known: true, fetched: true };
        emit();
      }
    } catch {
      // offline: the cached or fallback limits stay
    } finally {
      if (current === token) {
        inflight = null;
        current = null;
      }
    }
  })();
  inflight = run;
  return run;
}

/** Tests: forget everything between cases. */
export function resetEntitlements(): void {
  store = initial();
  inflight = null;
  current = null;
}

export interface EntitlementsView {
  entitlements: Entitlements;
  /** False while only the Free fallback is known. */
  known: boolean;
  refresh: () => Promise<void>;
}

export function useEntitlements(): EntitlementsView {
  const { info } = useSession();
  const userId = info?.user?.id ?? null;
  const s = useSyncExternalStore(subscribe, snapshot, snapshot);
  useEffect(() => {
    if (userId) void loadEntitlements(userId);
  }, [userId]);
  const current = s.userId === userId ? s : null;
  const cached = !current && userId ? readCache(userId) : null;
  return {
    entitlements: current?.value ?? cached ?? FREE_ENTITLEMENTS,
    known: current ? current.known : cached !== null,
    refresh: () => (userId ? loadEntitlements(userId, true) : Promise.resolve()),
  };
}

/**
 * While the app is locked to the plan screen (no plan picked, a plan that ended, a payment in
 * dispute or returned), nothing a plan allows is usable, so the plan screen and the Me row say
 * what is open instead of a plan's limits (defect round 3, October 29, 2026). Null otherwise.
 */
export function lockedLine(access: Access | null | undefined): string | null {
  switch (access?.state) {
    case "choose":
      return access.trial_used
        ? "Locked until you pick a plan · download still works"
        : "Pick your free trial to start";
    case "lapsed":
      return "Locked until you pick a plan · download still works";
    case "paused":
      return "Locked while the payment is checked · download still works";
    case "ended":
      return "Locked · download still works";
    default:
      return null;
  }
}

/** The plan's limits, or what is open while the app is locked. */
export function planLine(e: Entitlements): string {
  return lockedLine(e.access) ?? describeLimits(e);
}

/** One line for the plan screen and the Me row: what the plan allows, in plain words. */
export function describeLimits(e: Entitlements): string {
  const n = (v: number | null, one: string, many: string) =>
    v === null ? `unlimited ${many}` : `${v} ${v === 1 ? one : many}`;
  const goals = n(e.goals_active_max, "jar or goal", "jars and goals");
  const accounts = n(e.statement_accounts_max, "statement account", "statement accounts");
  const groups = e.groups_create
    ? "start and join challenges"
    : e.groups_join_max === null
      ? "join challenges"
      : `join ${e.groups_join_max} challenge${e.groups_join_max === 1 ? "" : "s"} at a time`;
  return `${goals} · ${accounts} · ${groups}`;
}

/**
 * Read-only bank and card linking (Phase 3, chunk 3.2; docs/security/linking.md). The server
 * hands back a Hosted Link URL; the user links on the provider's page and comes back to
 * /me/linking/done. The shared accounts (name, last four, type) arrive once, here, and become
 * device accounts; the server keeps only the sealed token and the institution's name.
 */

import type { components } from "@stackd/api-client";
import { useCallback, useEffect, useState } from "react";
import {
  type ApiFailure,
  api,
  failureOf,
  OFFLINE_MESSAGE,
  RECOVERY_HOLD_MESSAGE,
} from "../../data/api.ts";
import { type Account, type AccountType, newId, type StackdDb } from "../../data/db.ts";
import { goExternal } from "../billing/billing.ts";

export type LinkingOut = components["schemas"]["LinkingOut"];
export type FinishOut = components["schemas"]["FinishOut"];
export type LinkedConnection = components["schemas"]["LinkedConnection"];
export type LinkedAccount = components["schemas"]["LinkedAccount"];
export type LinkConsent = components["schemas"]["LinkConsentOut"];
export type Agreed = components["schemas"]["AgreedOut"];

export function isFailure(v: unknown): v is ApiFailure {
  return typeof v === "object" && v !== null && "status" in v && "code" in v;
}

export function useLinking() {
  const [status, setStatus] = useState<LinkingOut | null>(null);
  const [error, setError] = useState<ApiFailure | null>(null);
  const refresh = useCallback(async () => {
    const r = await api.GET("/api/linking");
    const failure = failureOf(r);
    if (failure) setError(failure);
    else {
      setError(null);
      setStatus(r.data as LinkingOut);
    }
  }, []);
  useEffect(() => {
    void refresh();
  }, [refresh]);
  return { status, error, refresh };
}

/** The permission's words (December 6, 2026): before a new link, or to renew one bank. */
export async function fetchLinkConsent(connectionId?: string): Promise<LinkConsent | ApiFailure> {
  const r = await api.GET("/api/linking/consent", {
    params: { query: connectionId ? { connection_id: connectionId } : {} },
  });
  return failureOf(r) ?? (r.data as LinkConsent);
}

/** The words sent back ticked, unchanged: the server builds them again and compares. */
function ticked(consent: LinkConsent) {
  return {
    consent: {
      version: consent.version,
      lines: consent.lines,
      agreement: consent.agreement,
      accepted: true as const,
    },
  };
}

/** Another year of reading one bank. */
export async function renewConnection(
  connectionId: string,
  consent: LinkConsent,
): Promise<ApiFailure | null> {
  const r = await api.POST("/api/linking/{connection_id}/renew", {
    params: { path: { connection_id: connectionId } },
    body: ticked(consent),
  });
  return failureOf(r);
}

/** What the person last agreed to for this bank; null for one linked before the words. */
export async function fetchAgreed(connectionId: string): Promise<Agreed | null | ApiFailure> {
  const r = await api.GET("/api/linking/{connection_id}/consent", {
    params: { path: { connection_id: connectionId } },
  });
  const failure = failureOf(r);
  if (failure?.status === 404 && failure.code === "none") return null;
  return failure ?? (r.data as Agreed);
}

/** Ask the server for a Hosted Link page and go there, with the permission the person ticked.
 * Call after `useStepUp().confirm`. */
export async function startLink(consent: LinkConsent): Promise<ApiFailure | null> {
  const r = await api.POST("/api/linking/start", { body: ticked(consent) });
  const failure = failureOf(r);
  if (failure) return failure;
  goExternal((r.data as { url: string }).url);
  return null;
}

/** "Sign in again" (chunk 3.4): Plaid's update mode for a connection the bank paused. */
export async function startRelink(connectionId: string): Promise<ApiFailure | null> {
  const r = await api.POST("/api/linking/{connection_id}/relink", {
    params: { path: { connection_id: connectionId } },
  });
  const failure = failureOf(r);
  if (failure) return failure;
  goExternal((r.data as { url: string }).url);
  return null;
}

/**
 * "Add them" (invariant 96): Plaid's update mode with account selection on a bank that has
 * opened accounts the person hasn't shared. Call after `useStepUp().confirm`.
 */
export async function startAddAccounts(connectionId: string): Promise<ApiFailure | null> {
  const r = await api.POST("/api/linking/{connection_id}/add-accounts", {
    params: { path: { connection_id: connectionId } },
  });
  const failure = failureOf(r);
  if (failure) return failure;
  goExternal((r.data as { url: string }).url);
  return null;
}

/** "Not now" on that offer: it comes back only when the bank adds another account. */
export async function dismissNewAccounts(connectionId: string): Promise<ApiFailure | null> {
  const r = await api.POST("/api/linking/{connection_id}/new-accounts/dismiss", {
    params: { path: { connection_id: connectionId } },
  });
  return failureOf(r);
}

export async function finishLink(sessionId: string): Promise<FinishOut | ApiFailure> {
  const r = await api.POST("/api/linking/finish", { body: { session_id: sessionId } });
  return failureOf(r) ?? (r.data as FinishOut);
}

export async function disconnect(db: StackdDb, connectionId: string): Promise<ApiFailure | null> {
  const r = await api.DELETE("/api/linking/{connection_id}", {
    params: { path: { connection_id: connectionId } },
  });
  const failure = failureOf(r);
  if (failure && failure.status !== 404) return failure;
  await unlinkAccounts(db, connectionId);
  return null;
}

/** Plaid's account type → ours; anything else (loans, brokerage) is not used. */
export function accountTypeOf(a: LinkedAccount): AccountType | null {
  if (a.type === "credit") return "credit_card";
  if (a.type !== "depository") return null;
  return a.subtype === "savings" ? "savings" : a.subtype === "checking" ? "checking" : null;
}

/**
 * Turn the shared accounts into device accounts. An account already linked keeps its place;
 * one the user imported statements into (same type and last four) is adopted, so linked and
 * uploaded entries share one account; otherwise a new account is made. Returns what was used.
 */
export async function attachAccounts(
  db: StackdDb,
  connections: LinkedConnection[],
  now: Date = new Date(),
): Promise<{ used: Account[]; skipped: LinkedAccount[] }> {
  const used: Account[] = [];
  const skipped: LinkedAccount[] = [];
  await db.transaction("rw", db.accounts, async () => {
    const existing = await db.accounts.toArray();
    for (const conn of connections) {
      for (const shared of conn.accounts) {
        const type = accountTypeOf(shared);
        if (!type) {
          skipped.push(shared);
          continue;
        }
        const ref = { connection_id: conn.id, account_id: shared.account_id };
        const match =
          existing.find((a) => a.linked?.account_id === shared.account_id) ??
          existing.find(
            (a) => !a.linked && a.type === type && shared.mask !== null && a.last4 === shared.mask,
          );
        if (match) {
          const updated: Account = {
            ...match,
            linked: ref,
            institution: match.institution ?? conn.institution_name,
          };
          await db.accounts.put(updated);
          Object.assign(match, updated);
          used.push(updated);
        } else {
          const account: Account = {
            id: newId(),
            label: shared.name,
            type,
            last4: shared.mask,
            institution: conn.institution_name,
            currency: "USD",
            created_at: now.toISOString(),
            linked: ref,
          };
          await db.accounts.add(account);
          existing.push(account);
          used.push(account);
        }
      }
    }
  });
  return { used, skipped };
}

/**
 * After Disconnect: the accounts and every entry stay; only the link is forgotten. The entries
 * forget the bank's ids too (invariant 106, November 29, 2026): linking the same bank again
 * gives every transaction a new id, so the sync takes these rows over instead of adding the
 * whole history a second time.
 */
export async function unlinkAccounts(db: StackdDb, connectionId: string): Promise<void> {
  const stamp = new Date().toISOString();
  await db.transaction("rw", [db.accounts, db.entries, db.debts, db.net_worth_items], async () => {
    const all = await db.accounts.toArray();
    for (const a of all) {
      if (a.linked?.connection_id !== connectionId) continue;
      await db.accounts.put({ ...a, linked: null });
      const rows = await db.entries.where("account_id").equals(a.id).toArray();
      for (const e of rows)
        if (e.provider_txn_id)
          await db.entries.update(e.id, { provider_txn_id: undefined, updated_at: stamp });
    }
    // Its loans and investment values stay as the person's own, no longer updated
    // (December 6, 2026), like its accounts and entries.
    for (const d of await db.debts.toArray())
      if (d.linked?.connection_id === connectionId)
        await db.debts.put({ ...d, linked: null, updated_at: stamp });
    for (const n of await db.net_worth_items.toArray())
      if (n.linked?.connection_id === connectionId)
        await db.net_worth_items.put({ ...n, linked: null, origin: null, updated_at: stamp });
  });
}

export const LINK_ERRORS: Record<string, string> = {
  plan_limit: "Your plan's connections are all in use. Disconnect one, or see plans.",
  linking_unavailable: "Linking isn't available right now. Statement upload still works.",
  session_used: "That link was already finished. Your connections are below.",
  session_expired: "That link took too long. Start again from Linked banks & cards.",
  not_found: "We couldn't find that link. Start again from Linked banks & cards.",
  login_required: "Your bank needs you to sign in again. Tap Sign in again next to it.",
  connection_revoked: "Access was withdrawn at the bank. Disconnect it, then link it again.",
  renew_required: "Your year of permission ended. Tap Keep reading to renew it.",
  consent_outdated: "The terms changed. Open them again to see what's new.",
  consent_mismatch: "The terms changed. Open them again to see what's new.",
  recently_recovered: RECOVERY_HOLD_MESSAGE,
  offline: OFFLINE_MESSAGE,
};

export function linkErrorText(code: string): string {
  if (code === "recently_recovered") return RECOVERY_HOLD_MESSAGE;
  return LINK_ERRORS[code] ?? "Something went wrong reaching your bank's provider. Try again.";
}

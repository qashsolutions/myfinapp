import "../auth/auth.css";

import { Button, Card, List, ListRow, Sheet } from "@stackd/ui";
import { useLiveQuery } from "dexie-react-hooks";
import { useState } from "react";
import { ScreenHeader } from "../../app/layout/ScreenHeader.tsx";
import { Word } from "../../app/layout/Word.tsx";
import { useDb } from "../../data/DbProvider.tsx";
import { shortDate, shortTime } from "../../lib/dates.ts";
import { formatDate } from "../../lib/format.ts";
import { useEntitlements } from "../billing/entitlements.ts";
import { PlanLimit } from "../billing/PlanLimit.tsx";
import { useStepUp } from "../security/StepUpPrompt.tsx";
import {
  disconnect,
  dismissNewAccounts,
  linkErrorText,
  startAddAccounts,
  startLink,
  startRelink,
  useLinking,
} from "./linking.ts";
import { describeReport, syncAll } from "./sync.ts";

/**
 * Me → Linked banks & cards (Phase 3, chunk 3.2; docs/spec.md "Bank linking", no mockup):
 * what linking reads and never reads, the connections with one-tap Disconnect, and Connect,
 * which runs the passkey check and then sends the browser to the provider's own page.
 */
export function LinkedAccounts() {
  const { db } = useDb();
  const stepUp = useStepUp();
  const { status, error, refresh } = useLinking();
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [leaving, setLeaving] = useState<{ id: string; name: string } | null>(null);
  const accounts = useLiveQuery(() => db.accounts.toArray(), [db]) ?? [];

  const connections = status?.connections ?? [];
  const cap = status?.max_connections;
  const full = cap !== null && cap !== undefined && connections.length >= cap;
  // Invariant 99: a trial links one bank, which goes when it ends unless a plan is picked.
  const onTrial = useEntitlements().entitlements.access?.state === "trial";

  async function connect() {
    setNote(null);
    if (!(await stepUp.confirm("Linking a bank or card"))) return;
    setBusy(true);
    const failure = await startLink();
    setBusy(false);
    if (failure) setNote(linkErrorText(failure.code));
  }

  async function syncNow() {
    setNote(null);
    setBusy(true);
    const { report, failures } = await syncAll(db, connections);
    setBusy(false);
    await refresh();
    if (failures.length) {
      setNote(linkErrorText(failures[0]?.code ?? ""));
      return;
    }
    const changed = describeReport(report);
    setNote(changed ? `${changed}.` : "Up to date.");
  }

  async function signInAgain(id: string) {
    setNote(null);
    setBusy(true);
    const failure = await startRelink(id);
    setBusy(false);
    if (failure) setNote(linkErrorText(failure.code));
  }

  async function addAccounts(id: string) {
    setNote(null);
    if (!(await stepUp.confirm("Sharing more accounts"))) return;
    setBusy(true);
    const failure = await startAddAccounts(id);
    setBusy(false);
    if (failure) setNote(linkErrorText(failure.code));
  }

  async function notNow(id: string) {
    setNote(null);
    setBusy(true);
    const failure = await dismissNewAccounts(id);
    setBusy(false);
    if (failure && failure.status !== 404) setNote(linkErrorText(failure.code));
    await refresh();
  }

  async function confirmDisconnect() {
    if (!leaving) return;
    setBusy(true);
    const failure = await disconnect(db, leaving.id);
    setBusy(false);
    if (failure) {
      setNote(linkErrorText(failure.code));
      return;
    }
    setNote(`${leaving.name} is disconnected. Its accounts and entries stay on this device.`);
    setLeaving(null);
    await refresh();
  }

  return (
    <>
      <ScreenHeader title="Linked banks & cards" back="/me/data" actions={null} />
      <Card as="section" aria-labelledby="link-what-h">
        <h2 className="sk-card__title" id="link-what-h">
          Read-only, and only if you want it
        </h2>
        <ul className="terms__list">
          <li>
            Reads your transactions. For cards: statement balance, due date and minimum. Also the
            credit limit and APR.
          </li>
          <li>It can never move money.</li>
          <li>We never see bank passwords or account numbers.</li>
          <li>
            You sign in on your bank's own page. It opens through our provider, Plaid. You pick each
            account.
          </li>
          <li>
            Transactions pass through our server to this device. Our server doesn't keep them.
          </li>
          <li>Statement upload still works for every account.</li>
        </ul>
      </Card>

      {note ? (
        <p className="auth__hint" role="status">
          {note}
        </p>
      ) : null}
      {error ? (
        <p className="auth__error" role="alert">
          {linkErrorText(error.code)}
        </p>
      ) : null}

      {status && !status.available ? (
        <Card as="div">
          <p>Linking isn't switched on yet. Statement upload works for every account meanwhile.</p>
        </Card>
      ) : null}
      {status?.available && cap === 0 ? (
        <PlanLimit>
          Linking banks and cards comes with Connected. That's up to 3 connections.
        </PlanLimit>
      ) : null}

      {connections
        .filter((c) => c.new_accounts)
        .map((c) => (
          <Card
            as="div"
            key={`new-${c.id}`}
            role="group"
            aria-label={`New accounts at ${c.institution_name}`}
          >
            <Word>Found</Word>
            <p>New accounts at {c.institution_name}. Pick which ones Qash can read.</p>
            <span className="link-actions">
              <Button size="sm" onClick={() => addAccounts(c.id)} disabled={busy}>
                Add them
              </Button>
              <Button size="sm" variant="secondary" onClick={() => notNow(c.id)} disabled={busy}>
                Not now
              </Button>
            </span>
          </Card>
        ))}

      {connections.length > 0 ? (
        <section aria-labelledby="link-list-h">
          <h2 className="section-title" id="link-list-h">
            Connected
          </h2>
          <List card>
            {connections.map((c) => {
              const here = accounts.filter((a) => a.linked?.connection_id === c.id);
              const names = here
                .map((a) => (a.last4 ? `${a.label} ••${a.last4}` : a.label))
                .join(", ");
              return (
                <ListRow
                  key={c.id}
                  label={c.institution_name}
                  sublabel={`${connectionState(c)}${names ? ` · ${names}` : ""}`}
                  value={
                    <span className="link-actions">
                      {c.status === "login_required" ? (
                        <Button size="sm" onClick={() => signInAgain(c.id)} disabled={busy}>
                          Sign in again
                        </Button>
                      ) : null}
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => setLeaving({ id: c.id, name: c.institution_name })}
                      >
                        Disconnect
                      </Button>
                    </span>
                  }
                />
              );
            })}
          </List>
          {cap !== 0 ? (
            <Button block variant="secondary" onClick={syncNow} disabled={busy}>
              {busy ? "Checking…" : "Check for new transactions"}
            </Button>
          ) : null}
        </section>
      ) : null}

      {status?.available && cap !== 0 ? (
        <>
          <Button block onClick={connect} disabled={busy || full}>
            {busy ? "Opening…" : "Connect a bank or card"}
          </Button>
          <p className="auth__fineprint">
            {onTrial
              ? full
                ? `Your trial links ${cap} bank. Pick Connected to link more. Or disconnect this one to link another.`
                : `Your trial links ${cap} bank. Pick a plan to keep it. Otherwise it's disconnected when the trial ends.`
              : full
                ? `Your plan includes ${cap} connection${cap === 1 ? "" : "s"}. Disconnect one to add another.`
                : "Linked accounts update when you open the app. They update again every 15 minutes while open."}
          </p>
        </>
      ) : null}

      <Sheet
        open={leaving !== null}
        onClose={() => setLeaving(null)}
        title={`Disconnect ${leaving?.name ?? ""}?`}
      >
        <p>
          We'll end Plaid's access and delete our copy. Your accounts and entries stay on this
          device. You can still upload statements.
        </p>
        <Button block onClick={confirmDisconnect} disabled={busy}>
          {busy ? "Disconnecting…" : "Disconnect"}
        </Button>
        <Button block variant="secondary" onClick={() => setLeaving(null)}>
          Keep it
        </Button>
      </Sheet>
    </>
  );
}

function connectionState(c: {
  status: string;
  created_at: string;
  last_synced_at?: string | null;
}): string {
  if (c.status === "login_required") return "Your bank needs you to sign in again";
  if (c.status === "revoked")
    return "Access was withdrawn at the bank. Disconnect, then link again";
  if (c.last_synced_at)
    return `Updated ${shortDate(c.last_synced_at)}, ${shortTime(c.last_synced_at)}`;
  return `Linked ${formatDate(c.created_at)}`;
}

import { Button, Card } from "@stackd/ui";
import { useEffect, useId, useState } from "react";
import { type ApiFailure, failureText } from "../../data/api.ts";
import { formatDate } from "../../lib/format.ts";
import { useStepUp } from "../security/StepUpPrompt.tsx";
import { isFailure } from "./billing.ts";
import { addPass, fetchPasses, type Passes, removePass } from "./testerPass.ts";

const ERRORS: Record<string, string> = {
  passes_full: "All passes are in use. Remove one first.",
  pass_exists: "That email already has a pass.",
  invalid_email: "That doesn't look like an email.",
};

/**
 * Tester passes, for the admin only (invariant 128): who is invited, who started and when each
 * ends; invite by email (Qash sends the install link); Remove ends a pass now.
 */
export function TesterPasses() {
  const stepUp = useStepUp();
  const emailId = useId();
  const [passes, setPasses] = useState<Passes | null>(null);
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  useEffect(() => {
    void fetchPasses().then((r) => {
      if (!isFailure(r)) setPasses(r);
    });
  }, []);

  function show(r: Passes | ApiFailure, done: string) {
    if (isFailure(r)) {
      setNote(ERRORS[r.code ?? ""] ?? failureText(r, "Couldn't save. Try again."));
      return false;
    }
    setPasses(r);
    setNote(done);
    return true;
  }

  async function invite() {
    const typed = email.trim();
    if (!typed) {
      setNote("Type their email first.");
      document.getElementById(emailId)?.focus();
      return;
    }
    if (!(await stepUp.confirm("Inviting a tester"))) return;
    setBusy(true);
    const ok = show(await addPass(typed), `Invited. We emailed ${typed} the install link.`);
    setBusy(false);
    if (ok) setEmail("");
  }

  async function remove(id: string, who: string) {
    if (!(await stepUp.confirm("Removing a tester pass"))) return;
    setBusy(true);
    show(await removePass(id), `Removed ${who}'s pass.`);
    setBusy(false);
  }

  return (
    <Card as="section" aria-label="Tester passes">
      <p className="sk-card__eyebrow">Tester passes · only you see this</p>
      <p>
        {passes
          ? `${passes.max - passes.left} of ${passes.max} used. Each is ${passes.days} days of Connected, free.`
          : "Loading…"}
      </p>
      <form
        className="tester-passes__add"
        onSubmit={(e) => {
          e.preventDefault();
          void invite();
        }}
      >
        <label htmlFor={emailId} className="sr-only">
          Tester's email
        </label>
        <input
          id={emailId}
          type="email"
          className="auth__input"
          placeholder="Their email"
          autoComplete="off"
          value={email}
          onChange={(e) => {
            setEmail(e.target.value);
            setNote(null);
          }}
        />
        <Button type="submit" size="sm" disabled={busy}>
          Invite
        </Button>
      </form>
      {note ? (
        <p className="auth__note" role="status">
          {note}
        </p>
      ) : null}
      {passes && passes.passes.length > 0 ? (
        <ul className="tester-passes__list">
          {passes.passes.map((p) => (
            <li key={p.id}>
              <span className="tester-passes__who">{p.email}</span>
              <span className="tester-passes__state">
                {p.state === "invited"
                  ? "Invited, not started"
                  : p.state === "running" && p.ends_at
                    ? `Ends ${formatDate(p.ends_at)}`
                    : "Ended"}
              </span>
              <Button
                size="sm"
                variant="ghost"
                disabled={busy}
                aria-label={`Remove ${p.email}`}
                onClick={() => void remove(p.id, p.email)}
              >
                Remove
              </Button>
            </li>
          ))}
        </ul>
      ) : null}
    </Card>
  );
}

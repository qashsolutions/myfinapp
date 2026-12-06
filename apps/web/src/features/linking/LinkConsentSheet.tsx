import "../billing/billing.css";
import { Button, Sheet } from "@stackd/ui";
import { useEffect, useId, useState } from "react";
import { Word } from "../../app/layout/Word.tsx";
import type { LinkConsent } from "./linking.ts";

/**
 * "Before you link" and "Keep reading" (December 6, 2026; docs/security/linking.md): who reads,
 * from where, what, why, for how long and how to stop, as the server wrote it, then a box to
 * tick. Built to the authorized-third-party duties of Section 1033 as written in 2024. The
 * button stays tappable and says what's missing (never a dead button).
 */
export function LinkConsentSheet({
  consent,
  title,
  action,
  busy,
  onAgree,
  onClose,
}: {
  consent: LinkConsent | null;
  title: string;
  action: string;
  busy: boolean;
  onAgree: (consent: LinkConsent) => void;
  onClose: () => void;
}) {
  const agreeId = useId();
  const [agreed, setAgreed] = useState(false);
  const [missing, setMissing] = useState(false);
  useEffect(() => {
    if (consent) {
      setAgreed(false);
      setMissing(false);
    }
  }, [consent]);
  return (
    <Sheet open={consent !== null} onClose={onClose} title={title}>
      {consent ? (
        <div className="consent">
          <Word>Read-only</Word>
          <dl className="link-terms">
            {consent.points.map((p: LinkConsent["points"][number]) => (
              <div key={p.head ?? p.text}>
                <dt>{p.head}</dt>
                <dd>{p.text}</dd>
              </div>
            ))}
          </dl>
          <label className="consent__agree" htmlFor={agreeId}>
            <input
              id={agreeId}
              type="checkbox"
              checked={agreed}
              onChange={(e) => {
                setAgreed(e.target.checked);
                setMissing(false);
              }}
            />
            <span>{consent.agreement}</span>
          </label>
          {missing ? (
            <p className="auth__error" role="alert">
              Tick the box to continue.
            </p>
          ) : null}
          <Button
            block
            disabled={busy}
            onClick={() => {
              if (!agreed) {
                setMissing(true);
                document.getElementById(agreeId)?.focus();
                return;
              }
              onAgree(consent);
            }}
          >
            {busy ? "Opening…" : action}
          </Button>
        </div>
      ) : null}
    </Sheet>
  );
}

/** "What you agreed to": the kept lines, as they were ticked. */
export function AgreedSheet({
  name,
  lines,
  agreedOn,
  onClose,
}: {
  name: string | null;
  lines: string[] | null;
  agreedOn: string | null;
  onClose: () => void;
}) {
  return (
    <Sheet open={name !== null} onClose={onClose} title={`What you agreed to · ${name ?? ""}`}>
      {lines ? (
        <>
          {agreedOn ? <p className="auth__hint">Agreed {agreedOn}.</p> : null}
          <ul className="link-agreed">
            {lines.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </>
      ) : (
        <p>Linked before we showed these terms. You'll see them when you renew.</p>
      )}
    </Sheet>
  );
}

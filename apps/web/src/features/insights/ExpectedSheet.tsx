import "../auth/auth.css";

import { Button, Sheet } from "@stackd/ui";
import { useId, useState } from "react";
import { useDb } from "../../data/DbProvider.tsx";
import { ignoreClosed } from "../../data/db.ts";
import { todayIso } from "../../lib/format.ts";
import { markExpected, NOTE_MAX } from "./expected.ts";

/**
 * "It's expected" (owner, December 15, 2026): a category running above usual that the person
 * knows about, with an optional note. Saving leaves it out of every "above usual" flag until
 * Undo under Running higher than usual.
 */
export function ExpectedSheet({
  categoryId,
  name,
  onClose,
}: {
  categoryId: string;
  name: string;
  onClose: () => void;
}) {
  const { db } = useDb();
  const ids = useId();
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const save = () => {
    setBusy(true);
    void markExpected(db, categoryId, note, todayIso()).then(onClose, (e) => {
      setBusy(false);
      ignoreClosed(e);
    });
  };
  return (
    <Sheet open onClose={onClose} title="It's expected">
      <p className="auth__hint">We stop flagging {name}. Undo it anytime.</p>
      <label className="auth__field" htmlFor={`${ids}-note`}>
        <span className="auth__label">Note (optional)</span>
        <input
          id={`${ids}-note`}
          className="auth__input"
          value={note}
          maxLength={NOTE_MAX}
          autoComplete="off"
          placeholder="Law school, my daughter"
          onChange={(e) => setNote(e.target.value)}
        />
      </label>
      <Button block disabled={busy} onClick={save}>
        Save
      </Button>
    </Sheet>
  );
}

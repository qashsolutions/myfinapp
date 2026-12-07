import { useId, useState } from "react";
import { type ParsedStub, readPayStubPdf } from "../../importers/paystub.ts";

/**
 * Pick a pay stub PDF and read it on this device (Paycheck P.3). The file is read and let go:
 * never kept, never sent. What was read goes to the form to check before saving.
 */
export function PdfPick({
  title,
  sub,
  onRead,
}: {
  title: string;
  sub: string;
  onRead: (stub: ParsedStub) => void;
}) {
  const id = useId();
  const [state, setState] = useState<"idle" | "reading" | "unread" | "failed">("idle");
  async function pick(files: FileList | null) {
    const file = files?.[0];
    if (!file) return;
    setState("reading");
    const bytes = new Uint8Array(await file.arrayBuffer());
    // The reader loads on first use; a load that fails (a new version just landed, a dropped
    // connection) is tried once more before saying so. A file that isn't a stub is not retried.
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const stub = await readPayStubPdf(bytes);
        if (stub) {
          setState("idle");
          onRead(stub);
        } else setState("unread");
        return;
      } catch (e) {
        if (attempt === 1 || !isLoadFailure(e)) break;
      }
    }
    setState("failed");
  }
  return (
    <>
      <label className="pc-pick" htmlFor={id}>
        <span className="pc-pick__title">{state === "reading" ? "Reading your stub…" : title}</span>
        <span className="pc-pick__sub">{sub}</span>
        <input
          id={id}
          className="sr-only"
          type="file"
          accept=".pdf,application/pdf"
          onChange={(e) => void pick(e.target.files)}
        />
      </label>
      {state === "unread" || state === "failed" ? (
        <p className="auth__error" role="alert">
          {state === "unread"
            ? "Couldn't read this stub. Type it instead."
            : "Couldn't open this file. Try again, or type it."}
        </p>
      ) : null}
    </>
  );
}

/** A module that failed to load, as opposed to a file pdf.js refused. */
function isLoadFailure(e: unknown): boolean {
  const text = e instanceof Error ? `${e.name} ${e.message}` : String(e);
  return /dynamically imported module|Importing a module script failed|Failed to fetch|ChunkLoadError|Loading chunk/i.test(
    text,
  );
}

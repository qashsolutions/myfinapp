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
  const [state, setState] = useState<"idle" | "reading" | "unread">("idle");
  async function pick(files: FileList | null) {
    const file = files?.[0];
    if (!file) return;
    setState("reading");
    try {
      const stub = await readPayStubPdf(new Uint8Array(await file.arrayBuffer()));
      if (stub) {
        setState("idle");
        onRead(stub);
        return;
      }
    } catch {
      // A file pdf.js can't open reads as "couldn't read" below.
    }
    setState("unread");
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
      {state === "unread" ? (
        <p className="auth__error" role="alert">
          Couldn't read this stub. Type it instead.
        </p>
      ) : null}
    </>
  );
}

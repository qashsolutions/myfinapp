import { Button } from "@stackd/ui";
import { useId, useRef, useState } from "react";
import { Link, useNavigate } from "react-router";
import { useDb } from "../../data/DbProvider.tsx";
import type { Account } from "../../data/db.ts";
import { readFileText } from "../../data/files.ts";
import { maskFileName } from "../../importers/masking.ts";
import { PdfError } from "../../importers/pdf/index.ts";
import type { DocumentTotal } from "../../importers/totals.ts";
import { useEntitlements } from "../billing/entitlements.ts";
import { ENTRIES_PATH } from "../entries/paths.ts";
import { SWITCH_PATH } from "../switch/sources.ts";
import { AccountPicker, type AccountSuggestion } from "./AccountPicker.tsx";
import { AddedBefore } from "./AddedBefore.tsx";
import { AlreadyAdded } from "./AlreadyAdded.tsx";
import { MB, sizeOf } from "./batch.ts";
import { DocumentTotalCard } from "./DocumentTotalCard.tsx";
import { useDocumentHistory } from "./documentHistory.ts";
import { fileSha256, sameFile, sameTotal } from "./duplicates.ts";
import { fileSummary } from "./fileSummary.ts";
import { type ParsedFile, readPdfForImport, readTextForImport } from "./importFlow.ts";

/** What the statement says about its account, for a one-tap "New account" (OFX and PDF). */
function suggestionFor(chosen: Chosen | null): AccountSuggestion | null {
  const info = chosen?.parsed.ofx
    ? { ...chosen.parsed.ofx.account }
    : chosen?.parsed.pdf
      ? { ...chosen.parsed.pdf.account, institution: chosen.parsed.pdf.institution }
      : null;
  if (!info?.last4) return null;
  return { last4: info.last4, type: info.type ?? null, institution: info.institution ?? null };
}

export interface Chosen {
  file: File;
  text: string;
  parsed: ParsedFile;
  /** The file's SHA-256 (duplicates.fileSha256), kept with the import. */
  sha: string | null;
}

/** Step 1 of 3 (mockup F3Import): the file, read on this device, and the account it belongs to. */
export function UploadStatement({
  chosen,
  account,
  onFile,
  onAccount,
  onNext,
  onBatch,
}: {
  chosen: Chosen | null;
  account: Account | null;
  onFile: (c: Chosen | null) => void;
  onAccount: (a: Account) => void;
  onNext: () => void;
  /** Two or more files picked together (November 16, 2026): they go to the batch list. */
  onBatch?: (files: File[]) => void;
}) {
  const { entitlements } = useEntitlements();
  const id = useId();
  const [error, setError] = useState<string | null>(null);
  // A brokerage's positions page: nothing to import, but its total belongs in Net worth.
  const [holdings, setHoldings] = useState(false);
  // The file picked last, kept on screen even when it couldn't be read, so it's clear which one.
  const [refused, setRefused] = useState<string | null>(null);
  // A document with a total for Net worth (an investment account, a loan), and its file's name.
  const [found, setFound] = useState<{
    name: string;
    total: DocumentTotal;
    sha: string | null;
  } | null>(null);
  // Added before (owner decision, November 16, 2026): the Your documents id of the same file,
  // or of the same total, until the person says Add it anyway.
  const [same, setSame] = useState<{ id: string; why: string } | null>(null);
  const navigate = useNavigate();
  const { db } = useDb();
  const history = useDocumentHistory();
  // The same file added before (matched on its masked name, which is all that is kept).
  const current = chosen?.file.name ?? found?.name ?? null;
  const before = current ? history?.find((r) => r.name === maskFileName(current)) : undefined;
  const earlier = same ? history?.find((r) => r.id === same.id) : undefined;
  // Never a dead button: Read file stays tappable and says what's missing first.
  const [missing, setMissing] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const accounts = useRef<HTMLDivElement>(null);

  function next() {
    if (!chosen) {
      setMissing("Choose a statement file first.");
      fileInput.current?.focus();
      return;
    }
    if (!account) {
      setMissing("Pick which account this is.");
      accounts.current?.querySelector<HTMLElement>("input:not(:disabled), button")?.focus();
      return;
    }
    onNext();
  }

  async function pickAll(list: FileList | null) {
    const files = [...(list ?? [])];
    if (files.length > 1 && onBatch) {
      onBatch(files);
      return;
    }
    await pick(files[0]);
  }

  async function pick(file: File | undefined) {
    if (!file) return;
    // The plan's per-file size (plans.yaml import_file_mb).
    if (file.size > entitlements.import_file_mb * MB) {
      onFile(null);
      setFound(null);
      setHoldings(false);
      setRefused(file.name);
      setError(
        `This file is ${sizeOf(file.size)}. The limit is ${entitlements.import_file_mb} MB each. Download one month, or a CSV instead.`,
      );
      return;
    }
    setError(null);
    setHoldings(false);
    setRefused(null);
    setFound(null);
    setSame(null);
    setMissing(null);
    try {
      const pdf = file.name.toLowerCase().endsWith(".pdf") || file.type === "application/pdf";
      const text = pdf ? "" : await readFileText(file);
      const read = pdf
        ? await readPdfForImport(new Uint8Array(await file.arrayBuffer()))
        : await readTextForImport(file.name, text);
      const sha = await fileSha256(file);
      const exact = await sameFile(db, sha);
      if ("total" in read) {
        const total = exact ? null : await sameTotal(db, read.total);
        onFile(null);
        setFound({ name: file.name, total: read.total, sha });
        if (exact || total)
          setSame({
            id: (exact ?? total) as string,
            why: exact ? "This exact file" : "The same total",
          });
        return;
      }
      onFile({ file, text, parsed: read.parsed, sha });
      if (exact) setSame({ id: exact, why: "This exact file" });
    } catch (err) {
      onFile(null);
      setRefused(file.name);
      const isHoldings = err instanceof PdfError && err.code === "holdings";
      setHoldings(isHoldings);
      setError(
        err instanceof PdfError
          ? err.code === "no_text"
            ? "This PDF has no text we can read. It may be a scanned image. Download your bank's CSV, OFX or QFX."
            : isHoldings
              ? "This lists investments, not money in and out. Qash reads bank and card statements. Add this account's total in Net worth."
              : "We couldn't find transactions in this PDF. Download your bank's CSV, OFX or QFX."
          : "We couldn't read that file. Download your bank's CSV, OFX or QFX. Then try again.",
      );
    }
  }

  return (
    <>
      <label className="dropzone" htmlFor={id}>
        <span className="dropzone__icon" aria-hidden="true">
          <svg width="26" height="26" viewBox="0 0 24 24" aria-hidden="true">
            <path
              d="M12 16V5M7 10l5-5 5 5M5 19h14"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </span>
        <span className="dropzone__title">
          {chosen
            ? maskFileName(chosen.file.name)
            : found
              ? maskFileName(found.name)
              : refused
                ? maskFileName(refused)
                : "Choose a statement file"}
        </span>
        <span className="dropzone__sub">
          {chosen
            ? fileSummary(chosen.parsed)
            : found
              ? found.total.kind === "debt"
                ? "Loan statement · balance owed found · for Net worth"
                : "Investment account · total found · for Net worth"
              : refused
                ? holdings
                  ? "Investment holdings, not transactions · not imported"
                  : "Not imported · choose another file"
                : "Pick one or more: statements, investments, loans"}
        </span>
        <input
          ref={fileInput}
          id={id}
          type="file"
          accept=".csv,.ofx,.qfx,.pdf"
          multiple
          onChange={(e) => void pickAll(e.target.files)}
        />
      </label>
      {!chosen && !found ? (
        <p className="import-limits">
          Up to {entitlements.import_files_max}{" "}
          {entitlements.import_files_max === 1 ? "file" : "files"}, {entitlements.import_file_mb} MB
          each · {entitlements.import_batch_mb} MB in all · CSV, OFX, QFX or PDF
        </p>
      ) : null}
      <p className="import-note">
        <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
          <path
            d="M8 3h8a2 2 0 012 2v14a2 2 0 01-2 2H8a2 2 0 01-2-2V5a2 2 0 012-2zm3 15h2"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
          />
        </svg>
        Read one at a time, on this device. Never uploaded.
      </p>
      {error ? (
        <p className="auth__error" role="alert">
          {error}
          {holdings ? (
            <>
              {" "}
              <Link to="/net-worth">Open Net worth</Link>
            </>
          ) : null}
        </p>
      ) : null}
      {same && earlier ? (
        <AlreadyAdded
          earlier={earlier}
          why={same.why}
          anywayNote={
            found
              ? "Adding it anyway lets you update that line. Or add a second one."
              : "Adding it anyway never adds a transaction twice. What's already in Qash is skipped."
          }
          onKeep={() => navigate(earlier.id.startsWith("document:") ? "/net-worth" : ENTRIES_PATH)}
          onAnyway={() => setSame(null)}
        />
      ) : before ? (
        <p className="import-seen" role="status">
          Added before, on {before.added}: {before.became}.{" "}
          {found
            ? "Adding it again updates that line. A second line only if you choose."
            : "Importing it again skips what's already in Qash. Nothing counts twice."}
        </p>
      ) : null}
      {found && !same ? (
        <DocumentTotalCard
          key={found.name}
          total={found.total}
          fileName={found.name}
          fileSha={found.sha}
          onSaved={(id) => navigate("/net-worth", { state: { highlight: `worth-manual:${id}` } })}
        />
      ) : null}
      <div ref={accounts} hidden={found !== null || same !== null}>
        <AccountPicker
          value={account?.id ?? null}
          onChange={(a) => {
            setMissing(null);
            onAccount(a);
          }}
          suggest={suggestionFor(chosen)}
          onStartNew={() => setMissing(null)}
        />
      </div>
      <div className="auth__spacer" />
      {missing ? (
        <p className="auth__error" role="alert">
          {missing}
        </p>
      ) : null}
      {found || same ? null : (
        <Button block onClick={next}>
          Read file
        </Button>
      )}
      <p className="auth__fineprint">
        PDFs: text statements work, scans don't. If yours won't read, use CSV or OFX.
      </p>
      {!chosen && !found ? (
        <p className="auth__fineprint">
          <Link to={SWITCH_PATH}>Coming from another app?</Link> Bring your YNAB, Monarch or Mint
          history.
        </p>
      ) : null}
      {!chosen && !found && history ? <AddedBefore rows={history} /> : null}
    </>
  );
}

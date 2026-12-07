/**
 * Pay stubs read on the device (Paycheck P.3, December 7, 2026; spec "Paycheck"). From the
 * text lines of a stub PDF: the pay date, gross and net pay, and each line that came out with
 * this period's amount and the year to date. Fixed words only, never a guess: a line is a
 * deduction when its own words name a group, or when it sits under a taxes or deductions
 * heading; earnings, totals and anything naming an account, a number or an id are skipped,
 * and reading stops at net pay. Only numbers and line names come out: never a Social
 * Security number, an address or an employee id. Every amount goes through the engine.
 */
import type { PayStubGroup } from "../data/db.ts";
import { parseAmount } from "../engine/bridge.ts";
import { readDate } from "./totals.ts";

export interface ParsedStubLine {
  label: string;
  group: PayStubGroup;
  cents: number;
  ytd_cents: number | null;
}

export interface ParsedStub {
  pay_date: string | null;
  gross_cents: number | null;
  net_cents: number | null;
  ytd_gross_cents: number | null;
  ytd_net_cents: number | null;
  lines: ParsedStubLine[];
}

/** 1,234.56 / $1,234.56 / -222.50 / (222.50): always with cents, so hours and ids never match. */
const AMOUNT = /\(?-?\$?\d{1,3}(?:,\d{3})+\.\d{2}\)?|\(?-?\$?\d+\.\d{2}\)?/g;

const NET = /\bnet\s*(pay|check|amount)\b|\btake[\s-]?home\b/i;
const GROSS = /\bgross\b|\btotal\s+earnings\b/i;
const TOTAL = /\btotal\b/i;
/** A Social Security number's shape, or a run of 5+ digits (an id, an account): never kept. */
const SSN = /\b\d{3}-\d{2}-\d{4}\b/;
const PERSONAL = /\b\d{3}-\d{2}-\d{4}\b|\d{5,}/;
const SKIP =
  /\baccount\b|\bacct\b|\brouting\b|\bssn\b|\bnumber\b|\bemployee\s+id\b|\brate\b|\bhours?\b/i;

const TAX_HEADING = /\btax(es)?\b|\bwithholdings?\b|\bstatutory\b/i;
const DEDUCTION_HEADING =
  /\bdeductions?\b|\bbenefits?\b|\bvoluntary\b|\bpre[\s-]?tax\b|\bpost[\s-]?tax\b/i;
const EARNINGS_HEADING = /\bearnings?\b|\bpay\s+type\b/i;

/** The group a line's own words name, in this order; null when they name none. */
const WORDS: Array<[RegExp, PayStubGroup]> = [
  [
    /medicare|\bmed\/ee\b|\boasdi\b|\bfica\b|social\s+security|income\s+tax|withholding|\bsdi\b|\bsui\b|\bfli\b|\bpfl\b/i,
    "taxes",
  ],
  [/\blife\b|ad&d|disability|\bunion\b|\bdues\b|garnish|\bloan\b|charit/i, "other"],
  [/\b40[13]\s?\(?[kb]\)?|\b457\b|\broth\b|retire|pension/i, "retirement"],
  [/medical|\bmed\b|health|dental|vision|\bhsa\b|\bfsa\b/i, "health"],
  [/\btax\b/i, "taxes"],
];

export function groupOf(label: string): PayStubGroup | null {
  const words = label.replace(/\b(pre|post|after)[\s-]?tax\b/gi, " ");
  for (const [re, group] of WORDS) if (re.test(words)) return group;
  return null;
}

/** The label: the text before the first amount, tidied, long digit runs dropped, 40 at most. */
function labelOf(line: string, firstAmountAt: number): string {
  return line
    .slice(0, firstAmountAt)
    .replace(/\d{4,}/g, "")
    .replace(/[:\s]+$/, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 40);
}

async function centsOf(text: string): Promise<number | null> {
  const digits = text.replace(/[()$\s-]/g, "");
  try {
    return await parseAmount(digits);
  } catch {
    return null;
  }
}

export async function parsePayStub(lines: string[]): Promise<ParsedStub | null> {
  const out: ParsedStub = {
    pay_date: null,
    gross_cents: null,
    net_cents: null,
    ytd_gross_cents: null,
    ytd_net_cents: null,
    lines: [],
  };
  let section: "taxes" | "deductions" | "earnings" | null = null;
  for (const raw of lines) {
    const line = raw.replace(/\s+/g, " ").trim();
    if (!line) continue;
    if (!out.pay_date && /\b(pay|check|payment)\s*date\b/i.test(line)) {
      const m = /\b(?:pay|check|payment)\s*date\b:?(.*)/i.exec(line);
      out.pay_date = readDate(m?.[1] ?? "");
    }
    const amounts = [...line.matchAll(AMOUNT)];
    if (amounts.length === 0) {
      if (TAX_HEADING.test(line)) section = "taxes";
      else if (DEDUCTION_HEADING.test(line)) section = "deductions";
      else if (EARNINGS_HEADING.test(line)) section = "earnings";
      continue;
    }
    const first = amounts[0];
    if (!first || first.index === undefined) continue;
    if (PERSONAL.test(line.slice(0, first.index)) || SSN.test(line)) continue;
    const label = labelOf(line, first.index);
    const current = await centsOf(first[0]);
    const ytd = amounts[1] ? await centsOf(amounts[1][0]) : null;
    if (current === null) continue;
    if (NET.test(label)) {
      out.net_cents = current;
      out.ytd_net_cents = ytd;
      break;
    }
    if (GROSS.test(label)) {
      out.gross_cents = current;
      out.ytd_gross_cents = ytd;
      continue;
    }
    if (!label || TOTAL.test(label) || SKIP.test(label) || /\bdate\b/i.test(label)) continue;
    if (section === "earnings") continue;
    const group =
      groupOf(label) ?? (section === "taxes" ? "taxes" : section === "deductions" ? "other" : null);
    if (!group || current === 0) continue;
    out.lines.push({ label, group, cents: current, ytd_cents: ytd });
  }
  if (out.gross_cents === null && out.lines.length === 0) return null;
  return out;
}

/** A stub PDF to lines (pdf.js through unpdf, on the device), then read. */
export async function readPayStubPdf(bytes: Uint8Array): Promise<ParsedStub | null> {
  const { extractLines } = await import("./pdf/extract.ts");
  return parsePayStub(await extractLines(bytes));
}

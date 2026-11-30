// @vitest-environment node
/**
 * Hostile and oversized statement files (round 7, November 30, 2026). Statements are read on the
 * device, so a bad file must end in a plain refusal or a result, quickly: never a hang, a crash
 * or a tab that freezes. Each case has a time budget well above a normal file's.
 */
import { parseAmount } from "../../src/engine/bridge.ts";
import { parseFile, parsePdfFile } from "../../src/features/imports/importFlow.ts";
import { parseCsv } from "../../src/importers/csv.ts";
import { parseOfx } from "../../src/importers/ofx.ts";

async function within<T>(
  ms: number,
  work: () => Promise<T> | T,
): Promise<{ value?: T; error?: unknown; took: number }> {
  const t0 = performance.now();
  try {
    const value = await work();
    return { value, took: performance.now() - t0 };
  } catch (error) {
    return { error, took: performance.now() - t0 };
  }
}

const HEADER = "Date,Description,Amount\n";

describe("hostile CSV", () => {
  it("50,000 rows read in under 3 s", async () => {
    const rows = Array.from(
      { length: 50_000 },
      (_, i) => `2026-10-${String((i % 28) + 1).padStart(2, "0")},SHOP ${i},-${(i % 900) + 1}.25`,
    );
    const r = await within(3000, () => parseCsv(HEADER + rows.join("\n")));
    expect(r.error).toBeUndefined();
    expect(r.value?.rows.length).toBe(50_000);
    expect(r.took).toBeLessThan(3000);
  });

  it("a quote opened and never closed over 2 MB ends, without hanging", async () => {
    const r = await within(2000, () =>
      parseCsv(`${HEADER}2026-10-01,"${"x".repeat(2_000_000)}\n2026-10-02,B,-1`),
    );
    expect(r.took).toBeLessThan(2000);
  });

  it("one 5 MB line with no line breaks ends quickly", async () => {
    const r = await within(2000, () => parseCsv(`a,${"b,".repeat(2_500_000)}`));
    expect(r.took).toBeLessThan(2000);
  });

  it("binary garbage named .csv is refused or read as text, never a crash", async () => {
    const junk = Array.from({ length: 200_000 }, (_, i) =>
      String.fromCharCode((i * 7919) % 256),
    ).join("");
    const r = await within(2000, () => parseFile("statement.csv", junk));
    expect(r.took).toBeLessThan(2000);
    if (r.error) expect(r.error).toBeInstanceOf(Error);
  });

  it("a cell with HTML stays text, and an absurd amount is refused by the engine", async () => {
    const t = parseCsv(`${HEADER}2026-10-01,"<img src=x onerror=alert(1)>",-1.00\n`);
    expect(t.rows[0]?.[1]).toBe("<img src=x onerror=alert(1)>");
    await expect(parseAmount("9".repeat(5000))).rejects.toThrow();
  });
});

describe("hostile OFX", () => {
  it("100,000 tags opened and never closed end quickly", async () => {
    const r = await within(3000, () => parseOfx(`<OFX>${"<A>".repeat(100_000)}`, parseAmount));
    expect(r.took).toBeLessThan(3000);
  });

  it("an entity bomb is just text (no XML parser runs)", async () => {
    const bomb = `<?xml version="1.0"?><!DOCTYPE lolz [<!ENTITY lol "lol"><!ENTITY lol2 "&lol;&lol;&lol;&lol;&lol;&lol;&lol;&lol;&lol;&lol;"><!ENTITY lol3 "&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;">]><OFX><BANKMSGSRSV1><STMTTRNRS><STMTRS><BANKTRANLIST><STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20261001<TRNAMT>-1.00<NAME>&lol3;</STMTTRN></BANKTRANLIST></STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>`;
    const r = await within(1000, () => parseOfx(bomb, parseAmount));
    expect(r.took).toBeLessThan(1000);
    expect(JSON.stringify(r.value ?? {})).not.toContain("lollollol");
  });

  it("20,000 transactions read in under 5 s", async () => {
    const txn = (i: number) =>
      `<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>2026100${(i % 9) + 1}<TRNAMT>-${(i % 90) + 1}.00<FITID>${i}<NAME>SHOP ${i}</STMTTRN>`;
    const text = `<OFX><BANKMSGSRSV1><STMTTRNRS><STMTRS><BANKACCTFROM><ACCTID>12345678</BANKACCTFROM><BANKTRANLIST>${Array.from({ length: 20_000 }, (_, i) => txn(i)).join("")}</BANKTRANLIST></STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>`;
    const r = await within(5000, () => parseOfx(text, parseAmount));
    expect(r.error).toBeUndefined();
    expect(r.value?.rows.length).toBe(20_000);
    expect(r.took).toBeLessThan(5000);
  });
});

describe("hostile PDF", () => {
  it("random bytes named .pdf are refused, not a crash or a hang", async () => {
    const bytes = new Uint8Array(500_000).map((_, i) => (i * 2654435761) % 256);
    const r = await within(5000, () => parsePdfFile(bytes));
    expect(r.took).toBeLessThan(5000);
    expect(r.error).toBeDefined();
  });

  it("a PDF cut off half way is refused", async () => {
    const head = new TextEncoder().encode(
      "%PDF-1.7\n1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >>",
    );
    const r = await within(5000, () => parsePdfFile(head));
    expect(r.took).toBeLessThan(5000);
    expect(r.error).toBeDefined();
  });
});

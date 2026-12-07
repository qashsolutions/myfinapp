// @vitest-environment node
/**
 * The pay stub reader (Paycheck P.3, December 7, 2026): three made-up layouts, through pdf.js
 * on the device, to the same stub: pay date, $3,000 gross, $2,140 net, seven lines in their
 * groups with year to date. Nothing personal comes out.
 */
import { describe, expect, it } from "vitest";
import { groupOf, parsePayStub, readPayStubPdf } from "../../src/importers/paystub.ts";
import { STUB_A, STUB_B, STUB_C, stubLines, stubPdf } from "../fixtures/paystubs.ts";

const GROUPS = { taxes: 56000, retirement: 18000, health: 12000 };

function totals(lines: Array<{ group: string; cents: number }>) {
  const out: Record<string, number> = {};
  for (const l of lines) out[l.group] = (out[l.group] ?? 0) + l.cents;
  return out;
}

describe("pay stub reader", () => {
  for (const [name, rows] of [
    ["A, an earnings statement", STUB_A],
    ["B, Current / YTD sections", STUB_B],
    ["C, a check stub", STUB_C],
  ] as const) {
    it(`reads layout ${name} from a real PDF`, async () => {
      const stub = await readPayStubPdf(stubPdf(rows));
      expect(stub).not.toBeNull();
      expect(stub?.pay_date).toBe("2026-12-05");
      expect(stub?.gross_cents).toBe(300000);
      expect(stub?.net_cents).toBe(214000);
      expect(stub?.ytd_gross_cents).toBe(6900000);
      expect(stub?.ytd_net_cents).toBe(4922000);
      expect(stub?.lines).toHaveLength(7);
      expect(totals(stub?.lines ?? [])).toEqual(GROUPS);
      const sum = (stub?.lines ?? []).reduce((s, l) => s + l.cents, 0);
      expect(300000 - sum).toBe(214000);
      // The only text kept is the line names: none of the person, their number or address.
      const text = (stub?.lines ?? []).map((l) => l.label).join(" | ");
      for (const personal of ["Sam", "Sample", "000123", "XXX", "Street", "0000", "Account"])
        expect(text).not.toContain(personal);
    });
  }

  it("keeps the year to date per line", async () => {
    const stub = await parsePayStub(stubLines(STUB_A));
    expect(stub?.lines.find((l) => l.label === "Federal Income Tax")).toEqual({
      label: "Federal Income Tax",
      group: "taxes",
      cents: 22250,
      ytd_cents: 511750,
    });
  });

  it("groups by fixed words: Medicare is a tax, Med Pre-Tax is health, life is other", () => {
    expect(groupOf("Fed MED/EE")).toBe("taxes");
    expect(groupOf("Medicare Tax")).toBe("taxes");
    expect(groupOf("Med Pre-Tax")).toBe("health");
    expect(groupOf("401K Pre-Tax")).toBe("retirement");
    expect(groupOf("Roth 401(k)")).toBe("retirement");
    expect(groupOf("Vision")).toBe("health");
    expect(groupOf("Supplemental Life")).toBe("other");
    expect(groupOf("California")).toBeNull();
  });

  it("a page with no pay on it is not a stub", async () => {
    expect(await parsePayStub(["Hello", "Nothing here 12/05/2026"])).toBeNull();
  });

  it("a line carrying an SSN, an id or an account number is never kept, even under Deductions", async () => {
    const stub = await parsePayStub([
      "Gross Pay 3,000.00",
      "Deductions",
      "Employee 123-45-6789 1,000.00",
      "Ref 123456789 50.00",
      "Garnishment 0042 25.00",
      "Dental 24.00",
      "Net Pay 1,901.00",
    ]);
    const labels = (stub?.lines ?? []).map((l) => l.label);
    expect(labels).toEqual(["Garnishment", "Dental"]);
    expect(JSON.stringify(stub)).not.toMatch(/123-45|6789|123456789/);
  });

  it("hostile text stays text: markup in a line name is kept as plain words, capped at 40", async () => {
    const stub = await parsePayStub([
      "Gross Pay 1,000.00",
      "Deductions",
      '<img src=x onerror="alert(1)"> Union dues and a very long name that goes on 10.00',
      "Net Pay 990.00",
    ]);
    expect(stub?.lines[0]?.label.length).toBeLessThanOrEqual(40);
    expect(stub?.lines[0]?.group).toBe("other");
  });

  it("five thousand lines of noise read in time and give no stub", async () => {
    const noise = Array.from({ length: 5000 }, (_, i) => `Line ${i} of nothing much here`);
    const start = Date.now();
    expect(await parsePayStub(noise)).toBeNull();
    expect(Date.now() - start).toBeLessThan(2000);
  });
});

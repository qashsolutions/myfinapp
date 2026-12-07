/**
 * Made-up pay stubs for the pay stub reader (Paycheck P.3, December 7, 2026). Three common
 * layouts, invented end to end: no real employer, person, number or amount. Each pays $3,000
 * gross and $2,140 take-home, as in the design, with year-to-date at 23 paychecks.
 *
 * A: an earnings statement (signed amounts, "this period / year to date", "Net Pay").
 * B: sections with "Current / YTD" (Employee Taxes, Pre-Tax and Post-Tax Deductions; a state
 *    tax named only by its state).
 * C: a check stub (CAPITALS, brackets for amounts out, "NET CHECK", the deposit account after).
 */
import { buildPdf, type PdfLine } from "./pdf.ts";

type Row = Array<[number, string]>;

function layout(rows: Row[]): PdfLine[] {
  return rows.flatMap((cells, i) => cells.map(([x, text]) => ({ x, y: 50 + i * 16, text })));
}

export const STUB_A: Row[] = [
  [[50, "Example Works LLC"]],
  [[50, "Earnings Statement"]],
  [
    [50, "Period Ending: 12/05/2026"],
    [300, "Pay Date: 12/05/2026"],
  ],
  [
    [50, "Sam Sample"],
    [300, "Employee ID 000123"],
  ],
  [[50, "Social Security Number: XXX-XX-0000"]],
  [[50, "100 Example Street, Sampletown"]],
  [
    [50, "Earnings"],
    [200, "rate"],
    [260, "hours"],
    [330, "this period"],
    [430, "year to date"],
  ],
  [
    [50, "Regular"],
    [200, "37.50"],
    [260, "80.00"],
    [330, "3,000.00"],
    [430, "69,000.00"],
  ],
  [
    [50, "Gross Pay"],
    [330, "$3,000.00"],
    [430, "69,000.00"],
  ],
  [
    [50, "Statutory Deductions"],
    [330, "this period"],
    [430, "year to date"],
  ],
  [
    [50, "Federal Income Tax"],
    [330, "-222.50"],
    [430, "5,117.50"],
  ],
  [
    [50, "Social Security Tax"],
    [330, "-186.00"],
    [430, "4,278.00"],
  ],
  [
    [50, "Medicare Tax"],
    [330, "-43.50"],
    [430, "1,000.50"],
  ],
  [
    [50, "CA State Income Tax"],
    [330, "-108.00"],
    [430, "2,484.00"],
  ],
  [[50, "Voluntary Deductions"]],
  [
    [50, "401K"],
    [330, "-180.00"],
    [430, "4,140.00"],
  ],
  [
    [50, "Medical"],
    [330, "-96.00"],
    [430, "2,208.00"],
  ],
  [
    [50, "Dental"],
    [330, "-24.00"],
    [430, "552.00"],
  ],
  [
    [50, "Net Pay"],
    [330, "$2,140.00"],
    [430, "49,220.00"],
  ],
];

export const STUB_B: Row[] = [
  [[50, "Example Works LLC - Pay stub"]],
  [[50, "Pay period Nov 22, 2026 - Dec 5, 2026"]],
  [[50, "Pay date Dec 5, 2026"]],
  [
    [50, "Description"],
    [330, "Current"],
    [430, "YTD"],
  ],
  [
    [50, "Gross Earnings"],
    [330, "3,000.00"],
    [430, "69,000.00"],
  ],
  [[50, "Employee Taxes"]],
  [
    [50, "Federal Income Tax"],
    [330, "222.50"],
    [430, "5,117.50"],
  ],
  [
    [50, "Social Security"],
    [330, "186.00"],
    [430, "4,278.00"],
  ],
  [
    [50, "Medicare"],
    [330, "43.50"],
    [430, "1,000.50"],
  ],
  [
    [50, "California"],
    [330, "108.00"],
    [430, "2,484.00"],
  ],
  [[50, "Pre-Tax Deductions"]],
  [
    [50, "401(k)"],
    [330, "180.00"],
    [430, "4,140.00"],
  ],
  [
    [50, "Medical"],
    [330, "96.00"],
    [430, "2,208.00"],
  ],
  [[50, "Post-Tax Deductions"]],
  [
    [50, "Dental"],
    [330, "24.00"],
    [430, "552.00"],
  ],
  [
    [50, "Total Deductions"],
    [330, "860.00"],
    [430, "19,780.00"],
  ],
  [
    [50, "Net Pay"],
    [330, "2,140.00"],
    [430, "49,220.00"],
  ],
];

export const STUB_C: Row[] = [
  [[50, "EXAMPLE WORKS LLC"]],
  [
    [50, "Check Date 12/05/2026"],
    [300, "Period 11/22/2026 to 12/05/2026"],
  ],
  [[50, "HOURS AND EARNINGS"]],
  [
    [50, "Salary"],
    [260, "80.00"],
    [330, "3,000.00"],
    [430, "69,000.00"],
  ],
  [
    [50, "TOTAL GROSS"],
    [330, "3,000.00"],
    [430, "69,000.00"],
  ],
  [[50, "WITHHOLDINGS"]],
  [
    [50, "Fed Income Tax"],
    [330, "(222.50)"],
    [430, "(5,117.50)"],
  ],
  [
    [50, "Fed OASDI/EE"],
    [330, "(186.00)"],
    [430, "(4,278.00)"],
  ],
  [
    [50, "Fed MED/EE"],
    [330, "(43.50)"],
    [430, "(1,000.50)"],
  ],
  [
    [50, "CA Income Tax"],
    [330, "(108.00)"],
    [430, "(2,484.00)"],
  ],
  [[50, "DEDUCTIONS"]],
  [
    [50, "401K Pre-Tax"],
    [330, "(180.00)"],
    [430, "(4,140.00)"],
  ],
  [
    [50, "Med Pre-Tax"],
    [330, "(96.00)"],
    [430, "(2,208.00)"],
  ],
  [
    [50, "Dental Pre-Tax"],
    [330, "(24.00)"],
    [430, "(552.00)"],
  ],
  [
    [50, "NET CHECK"],
    [330, "2,140.00"],
    [430, "49,220.00"],
  ],
  [
    [50, "Account XXXXXX0000"],
    [330, "2,140.00"],
  ],
];

export const stubPdf = (rows: Row[]) => buildPdf(layout(rows));

/** The same stub as plain text lines, for the reader without pdf.js. */
export const stubLines = (rows: Row[]) => rows.map((cells) => cells.map(([, t]) => t).join("   "));

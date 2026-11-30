import { tidyName } from "../../src/lib/tidyName.ts";

/** Bank text as a name people read (November 30, 2026); made-up examples. */
describe("tidyName", () => {
  it("drops the network's ID tail, masked digits and reference numbers", () => {
    expect(tidyName("EXAMPLE PAYROLL PPD ID: ••1234")).toBe("Example Payroll");
    expect(tidyName("EXAMPLE CREDIT CRD AUTOPAY PPD ID: ••4321")).toBe(
      "Example Credit Crd Autopay",
    );
    expect(tidyName("EXAMPLE CARD ONLINE PAYMENT ••5678 WEB ID: EXAMPLECO")).toBe(
      "Example Card Online Payment",
    );
    expect(tidyName("Online Transfer from CHK ...3363 transaction#: ••3809")).toBe(
      "Online Transfer from CHK ...3363",
    );
    expect(tidyName("CORNER MKT #214")).toBe("Corner Mkt");
    expect(tidyName("CVS PHARMACY 1234")).toBe("CVS Pharmacy 1234");
  });

  it("leaves a name already written in mixed case as it is", () => {
    expect(tidyName("Frontier Communications")).toBe("Frontier Communications");
    expect(tidyName("T-Mobile")).toBe("T-Mobile");
  });

  it("never returns nothing", () => {
    expect(tidyName("••1234")).toBe("••1234");
  });
});

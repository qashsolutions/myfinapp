import { RULES } from "@stackd/rules";
import { SCENARIOS, span } from "../src/calc/whatIf.ts";
import { BLOCKS, MAX_BLOCKS, parseStored, runPlan, START } from "../src/calc/whatIfBuilder.ts";

/**
 * The What if page (owner, December 2, 2026): every scenario is the app's own rule run on the
 * page, and Build your own runs whatif.plan. These check the wiring, not the maths (the rules'
 * golden cases do that).
 */
const AS_OF = "2026-12-02";
const starting = (fields: { id: string; value?: string }[]) =>
  Object.fromEntries(fields.map((f) => [f.id, f.value ?? ""]));

describe("the ready-made scenarios", () => {
  it.each(SCENARIOS.map((s) => [s.key, s] as const))(
    "%s gives an answer from its starting numbers",
    (_, s) => {
      const answer = s.run(starting(s.fields), AS_OF);
      expect("result" in answer).toBe(true);
      if ("result" in answer) {
        expect(answer.result.word).not.toBe("");
        expect(answer.result.line).not.toBe("");
      }
    },
  );

  it("one debt faster is whatif.debt with the payment as its minimum", () => {
    const loan = SCENARIOS.find((s) => s.key === "loan");
    const answer = loan?.run(
      { balance: "6,000", apr: "22.99", payment: "180", more: "100" },
      AS_OF,
    );
    const rule = RULES["whatif.debt"] as (i: never) => Record<string, unknown>;
    const out = rule({
      debts: [
        { id: "d", label: "Debt", balance_cents: 600000, apr_bps: 2299, min_payment_cents: 18000 },
      ],
      extra_cents: 0,
      add_cents: 10000,
      as_of: AS_OF,
    } as never);
    expect(answer && "result" in answer && answer.result.word).toBe("Sooner");
    expect(answer && "result" in answer && answer.result.line).toContain(
      span(out.months_sooner as number),
    );
  });

  it("a missing box is named and nothing runs", () => {
    const loan = SCENARIOS.find((s) => s.key === "loan");
    expect(loan?.run({ balance: "", apr: "5", payment: "10", more: "1" }, AS_OF)).toEqual({
      problem: { field: "balance", message: "Add the balance." },
    });
    expect(loan?.run({ balance: "abc", apr: "5", payment: "10", more: "1" }, AS_OF)).toEqual({
      problem: { field: "balance", message: "Check the balance." },
    });
  });

  it("a payment under the interest is Stuck, never a date", () => {
    const loan = SCENARIOS.find((s) => s.key === "loan");
    const answer = loan?.run({ balance: "10,000", apr: "30", payment: "10", more: "0" }, AS_OF);
    expect(answer && "result" in answer && answer.result.word).toBe("Stuck");
  });
});

describe("the grow tools (December 3, 2026)", () => {
  const tool = (key: string) => SCENARIOS.find((s) => s.key === key);

  it("money in X years says what was put in and what growth added", () => {
    const answer = tool("money")?.run(
      { saved: "10,000", monthly: "300", rate: "0", years: "10" },
      AS_OF,
    );
    // At 0% nothing grows: $10,000 + $300 x 120 = $46,000.
    expect(answer && "result" in answer && answer.result.headline).toBe("$46,000");
    expect(answer && "result" in answer && answer.result.details).toEqual([
      "You put in $46,000.00.",
      "Growth adds $0.00.",
    ]);
  });

  it("net worth by year has a row a year, and with an age the years read as ages", () => {
    const answer = tool("networth")?.run(
      {
        cash: "1,000",
        inv: "",
        inv_add: "",
        inv_rate: "5",
        ret: "",
        ret_add: "",
        ret_rate: "5",
        home: "",
        home_rate: "",
        car: "",
        car_rate: "",
        mort: "",
        mort_apr: "",
        mort_pay: "",
        debt: "",
        debt_apr: "",
        debt_pay: "",
        years: "3",
        age: "40",
      },
      AS_OF,
    );
    const r = answer && "result" in answer ? answer.result : null;
    expect(r?.table?.rows.map((row) => row[0])).toEqual(["Age 41", "Age 42", "Age 43"]);
    expect(r?.line).toBe("net worth at 43");
  });

  it("an empty net worth asks for something", () => {
    const blank = Object.fromEntries((tool("networth")?.fields ?? []).map((f) => [f.id, ""]));
    expect(tool("networth")?.run({ ...blank, years: "5" }, AS_OF)).toEqual({
      problem: { field: "cash", message: "Add something you own or owe." },
    });
  });
});

describe("Build your own", () => {
  it("the starting plan runs and pays the debts sooner", () => {
    const answer = runPlan(START, AS_OF);
    expect("result" in answer).toBe(true);
    if ("result" in answer) {
      expect(answer.result.word).toBe("Sooner");
      expect(answer.result.after).toHaveLength(5 * 12 + 1);
    }
  });

  it("savings on debt past what is saved says so at that block", () => {
    const answer = runPlan(
      { ...START, savings: "100", blocks: [{ kind: "lump", amount: "500" }] },
      AS_OF,
    );
    expect(answer).toEqual({
      problem: { field: "block-0", message: "That's more than your savings." },
    });
  });

  it("no debts at all reads as money saved", () => {
    const answer = runPlan(
      { ...START, debts: [], blocks: [{ kind: "save_more", amount: "50" }] },
      AS_OF,
    );
    expect("result" in answer && answer.result.word).toBe("More");
  });

  it("a stored plan is read back carefully: unknown blocks dropped, sizes capped", () => {
    expect(parseStored(null)).toBeNull();
    expect(parseStored("not json")).toBeNull();
    expect(parseStored('{"debts":1}')).toBeNull();
    const many = Array.from({ length: 20 }, () => ({ kind: "raise", amount: "1" }));
    const read = parseStored(
      JSON.stringify({
        ...START,
        blocks: [{ kind: "lottery", amount: "9" }, ...many],
        freedTo: "x",
      }),
    );
    expect(read?.blocks).toHaveLength(MAX_BLOCKS);
    expect(read?.blocks.every((b) => b.kind === "raise")).toBe(true);
    expect(read?.freedTo).toBe("debts");
  });

  it("every block in the palette runs", () => {
    for (const b of BLOCKS) {
      const answer = runPlan({ ...START, blocks: [{ kind: b.kind, amount: "100" }] }, AS_OF);
      expect("result" in answer).toBe(true);
    }
  });
});

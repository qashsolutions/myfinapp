/**
 * What fees cost (owner, December 5, 2026, after Empower's fee analyzer): Later's growth rule at
 * the middle rate and at the rate less the fee; the gap at retirement is the fee's cost.
 * Values worked out by hand.
 */
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { openDb, seedDefaults } from "../../src/data/db.ts";
import { installFakeApi, readySession } from "../fakeApi.ts";
import { renderApp } from "../render.tsx";

describe("What fees cost", () => {
  it("says the fee this year, what it takes by retirement, and what a lower fee keeps", async () => {
    const user = userEvent.setup();
    const db = openDb("u1");
    await seedDefaults(db);
    // One year to retirement, nothing added, middle rate 6%: $10,000 grows to
    // 10,000 × 1.005^12 = $10,616.78 with no fee; a 6% fee leaves 0% → $10,000.00, so the fee
    // takes $616.78. This year's fee: 6% of $10,000 = $600.00. At a 5% fee the rate is 1%:
    // 10,000 × (1 + 0.01/12)^12 = $10,100.46, so the lower fee keeps $100.46.
    await db.settings.put({
      key: "later.plan",
      value: {
        age_now: 66,
        retire_age: 67,
        start_cents: 0,
        monthly_cents: 0,
        rates_bps: [300, 600, 900],
        target_cents: 0,
      },
      updated_at: "2026-10-01T00:00:00Z",
    });
    installFakeApi({ session: readySession() });
    renderApp("/fee-check");
    const card = await screen.findByRole("region", { name: "Fee check" });
    expect(card).toHaveTextContent("Type the fee from your statement.");
    await user.type(within(card).getByLabelText("Invested today"), "10000");
    await user.type(within(card).getByLabelText("Yearly fee"), "6%");
    await waitFor(() => expect(card).toHaveTextContent("$600.00 this year · $616.78 by 67"));
    await user.type(within(card).getByLabelText("A lower fee to compare"), "5");
    await waitFor(() => expect(card).toHaveTextContent("At 5.00% you'd keep $100.46 more by 67."));
    // Remembered on this device for next time
    await waitFor(async () =>
      expect((await db.settings.get("fees.check"))?.value).toEqual({
        fee: "6%",
        lower: "5",
        balance: "10000",
      }),
    );
  });
});

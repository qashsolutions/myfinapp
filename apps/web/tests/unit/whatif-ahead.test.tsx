/**
 * What if in the website's layout (December 3, 2026): "How much will I have in X years?" and
 * "My net worth, year by year" start from the person's own Net worth and Later numbers, and
 * every box, rate and year is theirs to change. Expected values are worked by hand at 0%.
 */
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { openDb } from "../../src/data/db.ts";
import { axisMoney } from "../../src/features/whatif/ProjectionChart.tsx";
import { LAST_SETTING, readLast } from "../../src/features/whatif/WhatIfScreen.tsx";
import { todayIso } from "../../src/lib/format.ts";
import { installFakeApi, readySession } from "../fakeApi.ts";
import { renderApp } from "../render.tsx";

async function seedInvestments(cents: number) {
  await openDb("u1").net_worth_items.add({
    id: "nw-inv",
    kind: "asset",
    group: "investments",
    label: "Brokerage",
    value_cents: cents,
    source: "manual",
    ref_id: null,
    included: true,
    created_at: "2026-12-01T00:00:00Z",
    updated_at: "2026-12-01T00:00:00Z",
  });
}

describe("What if: grow my money", () => {
  it("money ahead starts from Net worth and Later, at Later's middle rate", async () => {
    const user = userEvent.setup();
    await seedInvestments(1_000_000);
    installFakeApi({ session: readySession() });
    renderApp("/what-if");
    await user.click(await screen.findByRole("radio", { name: "In X years" }));
    const form = await screen.findByRole("region", { name: "Your numbers: money ahead" });
    // $10,000 from Net worth; $200 a month and 5% from Later's starting plan.
    await waitFor(() => expect(within(form).getByLabelText("Saved today")).toHaveValue("10000"));
    expect(within(form).getByLabelText("Adding each month")).toHaveValue("200");
    expect(within(form).getByRole("radio", { name: "5%" })).toBeChecked();
    expect(within(form).getByRole("radio", { name: "10 years" })).toBeChecked();

    // At 0% for 1 year: $10,000 + 12 × $200 = $12,400, all of it put in.
    await user.click(within(form).getByRole("radio", { name: "0%" }));
    await user.type(within(form).getByLabelText("Your own number of years"), "1");
    await user.click(within(form).getAllByRole("button", { name: "Use" })[1] as HTMLElement);
    const answer = await screen.findByRole("region", { name: "Your money ahead" });
    await waitFor(() => expect(within(answer).getByRole("status")).toHaveTextContent("$12,400"));
    expect(within(answer).getByText("You put in $12,400.00.")).toBeInTheDocument();
    expect(within(answer).getByText("Growth adds $0.00.")).toBeInTheDocument();

    // An own amount each month: $500 → $10,000 + 12 × $500 = $16,000.
    const monthly = within(form).getByLabelText("Adding each month");
    await user.clear(monthly);
    await user.type(monthly, "500{Enter}");
    await waitFor(() => expect(within(answer).getByRole("status")).toHaveTextContent("$16,000"));

    // The years and the rate are remembered on this device.
    await waitFor(async () => {
      const last = readLast((await openDb("u1").settings.get(LAST_SETTING))?.value);
      expect(last).toMatchObject({ lever: "money", years: 1, rate_bps: 0 });
    });
  });

  it("net worth ahead adds what you own and owe, year by year", async () => {
    const user = userEvent.setup();
    await seedInvestments(1_000_000);
    installFakeApi({ session: readySession() });
    renderApp("/what-if?lever=networth");
    const form = await screen.findByRole("region", { name: "Your numbers: net worth ahead" });
    await user.click(within(form).getByRole("radio", { name: "0%" }));
    await user.click(within(form).getByRole("radio", { name: "5 years" }));
    // No debts: $10,000 + 60 × $200 = $22,000, five years from now.
    const answer = await screen.findByRole("region", { name: "Net worth ahead" });
    await waitFor(() => expect(within(answer).getByRole("status")).toHaveTextContent("$22,000"));
    expect(within(answer).getByRole("img")).toHaveAccessibleName(
      `Net worth by ${Number(todayIso().slice(0, 4)) + 5}: $22,000.00.`,
    );
    expect(within(answer).getByText("Today $10,000.00.")).toBeInTheDocument();
  });

  it("net worth ahead asks for Net worth when there's nothing to count", async () => {
    installFakeApi({ session: readySession() });
    renderApp("/what-if?lever=networth");
    const answer = await screen.findByRole("region", { name: "Net worth ahead" });
    expect(within(answer).getByRole("link", { name: "Net worth" })).toHaveAttribute(
      "href",
      "/net-worth",
    );
  });
});

describe("What if: the chart's axis", () => {
  it("puts the sign before the dollar sign", () => {
    expect(axisMoney(-30000)).toBe("-$300");
    expect(axisMoney(2200000)).toBe("$22k");
    expect(axisMoney(0)).toBe("$0");
  });
});

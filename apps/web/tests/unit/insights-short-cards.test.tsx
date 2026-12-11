/**
 * Insights, merged and short (owner, December 10, 2026: "merge some cards while not losing any
 * info and show a better visual"; "let the user sort them, prioritize and move the cards
 * around"). Eleven cards where there were sixteen; Your money this month and Net worth stay
 * full, the rest start short and open in place; Customize Insights makes any card short or full.
 * Made-up data only.
 */
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import axe from "axe-core";
import { openDb, seedDefaults } from "../../src/data/db.ts";
import { INSIGHT_CARDS, INSIGHTS_FULL } from "../../src/features/insights/InsightsHub.tsx";
import { installFakeApi, readySession } from "../fakeApi.ts";
import { renderApp } from "../render.tsx";
import { setViewportWidth } from "../setup.ts";

async function openInsights() {
  await seedDefaults(openDb("u1"));
  installFakeApi({ session: readySession() });
  const view = renderApp("/insights");
  await screen.findByRole("button", { name: "Customize Insights" });
  return view;
}

describe("Insights: merged and short cards", () => {
  it("eleven cards; the two full ones carry no Show more, the rest open in place", async () => {
    const user = userEvent.setup();
    expect(INSIGHT_CARDS).toHaveLength(11);
    expect(INSIGHTS_FULL).toEqual(["money", "worth"]);
    await openInsights();
    expect(screen.queryByRole("button", { name: "Show more of Your money this month" })).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Show more of Net worth, now and later" }),
    ).toBeNull();
    const open = await screen.findByRole("button", { name: "Show more of Bills & safe to spend" });
    expect(open).toHaveAccessibleDescription("What's coming, and what's left after it");
    const wrap = open.closest(".short-card") as HTMLElement;
    expect(wrap.querySelector(".short-card__body")).toHaveAttribute("inert");
    await user.click(open);
    expect(wrap).not.toHaveClass("short-card--short");
    expect(within(wrap).getByRole("link", { name: "Bills & safe to spend" })).toBeVisible();
    await user.click(
      within(wrap).getByRole("button", { name: "Show less of Bills & safe to spend" }),
    );
    expect(wrap).toHaveClass("short-card--short");
  });

  it("Customize Insights: All full, then one card short, kept", async () => {
    const user = userEvent.setup();
    await openInsights();
    await user.click(screen.getByRole("button", { name: "Customize Insights" }));
    const sheet = await screen.findByRole("dialog", { name: "Customize Insights" });
    await user.click(within(sheet).getByRole("button", { name: "All full" }));
    await user.click(within(sheet).getByRole("button", { name: "Short Your money this month" }));
    await user.click(within(sheet).getByRole("button", { name: "Done" }));
    await waitFor(async () => {
      const saved = (await openDb("u1").settings.get("insights.layout"))?.value as {
        full?: string[];
      };
      expect(saved.full).toHaveLength(10);
      expect(saved.full).not.toContain("money");
    });
    expect(
      await screen.findByRole("button", { name: "Show more of Your money this month" }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Show more of What if" })).toBeNull();
  });

  it("a merged card's picture is remembered on this device", async () => {
    const user = userEvent.setup();
    const view = await openInsights();
    const money = screen.getByRole("region", { name: "Your money this month" });
    expect(within(money).getByRole("button", { name: "In & out" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await user.click(within(money).getByRole("button", { name: "Fixed" }));
    view.unmount();
    renderApp("/insights");
    const again = await screen.findByRole("region", { name: "Your money this month" });
    expect(within(again).getByRole("button", { name: "Fixed" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    // Your month & year: the year is one tap away.
    const review = screen.getByRole("region", { name: "Your month & year" });
    expect(within(review).getByRole("button", { name: "Year" })).toBeInTheDocument();
  });

  it.each([390, 1440])("passes axe at %ipx", async (width) => {
    setViewportWidth(width);
    await openInsights();
    await screen.findByRole("button", { name: "Show more of Bills & safe to spend" });
    const grid = document.querySelector(".insight-grid") as HTMLElement;
    const results = await axe.run(grid, { rules: { "color-contrast": { enabled: false } } });
    expect(results.violations).toEqual([]);
  });
});

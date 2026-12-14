import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { openDb, seedDefaults } from "../../src/data/db.ts";
import { DEFAULT_ORDER, moveCard, normalizeLayout } from "../../src/features/home/homeLayout.ts";
import { installFakeApi, readySession } from "../fakeApi.ts";
import { renderApp } from "../render.tsx";

/** The h2 titles of Home's main pane, top to bottom. */
function cardTitles(): string[] {
  const main = document.querySelector(".home-focus");
  return [...(main?.querySelectorAll("h2") ?? [])].map((h) => h.textContent ?? "");
}

describe("Customize Home (owner decision, October 19, 2026)", () => {
  it("moves a card up and switches one off, and Home follows at once", async () => {
    const user = userEvent.setup();
    const db = openDb("u1");
    await seedDefaults(db);
    installFakeApi({ session: readySession() });
    renderApp("/");
    await user.click(await screen.findByRole("button", { name: "Customize Home" }));
    const sheet = await screen.findByRole("dialog", { name: "Customize Home" });
    const before = cardTitles();
    expect(before.indexOf("Next 30 days")).toBeGreaterThan(-1);

    // Next 30 days up to the top: it is 17th (Budget, Jars, Split bills and Challenge sit after
    // Your month; Streaks after Set aside, November 19, 2026; At a glance after This month and
    // Rainy day funds after Set aside, December 1, 2026; Watching after Budget, New entries and
    // Refunds after Found, December 5, 2026), sixteen moves up
    // Your money leads since December 6, 2026: seventeen moves up, of 23. Paycheck after At a
    // glance since December 7, 2026: eighteen, of 24. Money flow after This month since
    // December 8, 2026: nineteen, of 25. Covered until after Money flow, the same day: twenty,
    // of 26. Goal check-in after Your month, December 9, 2026: twenty-one, of 27. What matters
    // to you leads since the same day: twenty-two, of 28. Jars and Rainy day funds folded into
    // What matters to you on December 10, 2026: twenty, of 26.
    for (let i = 0; i < 20; i++)
      await user.click(within(sheet).getByRole("button", { name: "Move Next 30 days up" }));
    expect(within(sheet).getByRole("status")).toHaveTextContent("Next 30 days moved to 1 of 26");

    // Switch "Make Qash yours" off
    await user.click(within(sheet).getByRole("switch", { name: /Make Qash yours/ }));
    await user.click(within(sheet).getByRole("button", { name: "Done" }));

    // Under its parent (December 14, 2026): first of Ahead's cards.
    await waitFor(() =>
      expect(document.querySelector("#home-group-ahead h2")?.textContent).toBe("Next 30 days"),
    );
    expect(cardTitles().some((t) => t.startsWith("Make Qash yours"))).toBe(false);
    const saved = (await db.settings.get("home.layout"))?.value as {
      order: string[];
      hidden: string[];
    };
    expect(saved.order[0]).toBe("next30");
    expect(saved.hidden).toEqual(["setup"]);
    // Twenty clicks through the sheet: past 5 s on a busy machine.
  }, 15000);

  it("Recent entries can be switched off, and Reset brings everything back", async () => {
    const user = userEvent.setup();
    const db = openDb("u1");
    await seedDefaults(db);
    await db.settings.put({
      key: "home.layout",
      value: { order: DEFAULT_ORDER, hidden: ["recent", "setup"] },
      updated_at: "2026-10-19T00:00:00Z",
    });
    installFakeApi({ session: readySession() });
    renderApp("/");
    await screen.findByRole("button", { name: "Customize Home" });
    expect(screen.queryByRole("heading", { name: "Recent entries" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Customize Home" }));
    await user.click(await screen.findByRole("button", { name: "Reset to the usual order" }));
    expect(await screen.findByRole("heading", { name: "Recent entries" })).toBeInTheDocument();
  });

  it("the layout heals: unknown cards dropped, new ones in their default place, no repeats", () => {
    expect(normalizeLayout(undefined).order).toEqual(DEFAULT_ORDER);
    const healed = normalizeLayout({
      order: ["budget", "bogus", "budget", "kept"],
      hidden: ["x", "kept"],
    });
    // The person's own order holds (budget before kept); missing cards fill in around it, and a
    // card that leads by default still leads: What matters to you (December 9, 2026), then
    // Your money (December 6, 2026).
    expect(healed.order[0]).toBe("priorities");
    expect(healed.order[1]).toBe("worth");
    expect(healed.order[2]).toBe("budget");
    expect(healed.order.indexOf("budget")).toBeLessThan(healed.order.indexOf("kept"));
    expect(healed.order).toHaveLength(DEFAULT_ORDER.length);
    expect(healed.hidden).toEqual(["kept"]);
    // A layout saved before At a glance and Watching existed, rearranged by the person:
    // each new card lands right after the card before it by default, never at the bottom.
    const before = DEFAULT_ORDER.filter((id) => id !== "glance" && id !== "watch");
    const mine = ["next30", ...before.filter((id) => id !== "next30")];
    const grown = normalizeLayout({ order: mine, hidden: [] }).order;
    // (Money flow and Covered until sit between This month and At a glance since December 8,
    // 2026.)
    expect(grown.indexOf("glance")).toBe(grown.indexOf("covered") + 1);
    expect(grown.indexOf("watch")).toBe(grown.indexOf("budget") + 1);
    // A saved layout that still names the old Jars and Rainy day funds cards drops them.
    expect(
      normalizeLayout({ order: ["jars", "rainy", "kept"], hidden: ["jars"] }).order,
    ).not.toContain("jars");
    expect(grown[0]).toBe("next30");
    expect(moveCard(["a", "b", "c"] as never[], 2, 0)).toEqual(["c", "a", "b"]);
  });
});

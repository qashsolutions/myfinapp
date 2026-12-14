import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { openDb, seedDefaults } from "../../src/data/db.ts";
import { GROUP_OF, HOME_GROUPS, OPEN_KEY, TOP_CARDS } from "../../src/features/home/homeGroups.ts";
import { HOME_CARDS } from "../../src/features/home/homeLayout.ts";
import { installFakeApi, readySession } from "../fakeApi.ts";
import { renderApp } from "../render.tsx";

/** One focus, then parents (owner, December 14, 2026). */
describe("Home: the answer first, every other card under one parent", () => {
  it("puts every card under exactly one parent, or at the top", () => {
    for (const [id] of HOME_CARDS) {
      const top = TOP_CARDS.includes(id);
      const parents = HOME_GROUPS.filter((g) => (g.cards as readonly string[]).includes(id));
      expect(top ? 0 : 1, id).toBe(parents.length);
      expect(top || GROUP_OF.has(id), id).toBe(true);
    }
  });

  it("shows only the answer until a parent is opened, and remembers it on this device", async () => {
    // Nothing open: the default (tests otherwise start with every parent open).
    localStorage.removeItem(OPEN_KEY);
    const user = userEvent.setup();
    await seedDefaults(openDb("u1"));
    installFakeApi({ session: readySession() });
    const { unmount } = renderApp("/");
    expect(await screen.findByRole("region", { name: "This month" })).toBeInTheDocument();
    const ahead = await screen.findByRole("button", { name: "Ahead" });
    expect(ahead).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("link", { name: "Open the next 30 days" })).toBeNull();

    await user.click(ahead);
    expect(ahead).toHaveAttribute("aria-expanded", "true");
    expect(await screen.findByRole("link", { name: "Open the next 30 days" })).toBeInTheDocument();
    expect(JSON.parse(localStorage.getItem(OPEN_KEY) ?? "[]")).toEqual(["ahead"]);

    unmount();
    renderApp("/");
    expect(await screen.findByRole("link", { name: "Open the next 30 days" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Ahead" }));
    await waitFor(() =>
      expect(screen.queryByRole("link", { name: "Open the next 30 days" })).toBeNull(),
    );
    expect(localStorage.getItem(OPEN_KEY)).toBeNull();
  });
});

/**
 * Short cards on Home (owner, December 10, 2026: "short versions and one tap with tool tip, with
 * customization option to user"). Your money and This month stay full; every other card starts
 * short, opens in place with one tap and folds again; Customize Home makes any card short or
 * full, all at once, or back to the usual. Made-up data only.
 */
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import axe from "axe-core";
import { isShort } from "../../src/app/layout/cardLayout.ts";
import { openDb, seedDefaults } from "../../src/data/db.ts";
import {
  DEFAULT_FULL,
  DEFAULT_ORDER,
  normalizeLayout,
} from "../../src/features/home/homeLayout.ts";
import { installFakeApi, readySession } from "../fakeApi.ts";
import { renderApp } from "../render.tsx";
import { setViewportWidth } from "../setup.ts";

function db() {
  return openDb("u1");
}

async function openHome() {
  await seedDefaults(db());
  installFakeApi({ session: readySession() });
  renderApp("/");
  await screen.findByRole("button", { name: "Customize Home" });
}

function shortCardOf(name: RegExp | string): HTMLElement {
  const heading = screen.getByRole("heading", { name });
  const wrap = heading.closest(".short-card");
  if (!(wrap instanceof HTMLElement)) throw new Error(`no wrapper for ${String(name)}`);
  return wrap;
}

async function savedFull(): Promise<string[] | undefined> {
  return ((await db().settings.get("home.layout"))?.value as { full?: string[] } | undefined)?.full;
}

describe("Short cards on Home", () => {
  it("Your money and This month are full; Next 30 days is short and opens in place", async () => {
    const user = userEvent.setup();
    await openHome();
    // Full: no Open button over them.
    expect(screen.queryByRole("button", { name: "Show more of Your money" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Show more of This month" })).toBeNull();
    // Short: the card's top is there, inert, under one button.
    const open = await screen.findByRole("button", { name: "Show more of Next 30 days" });
    const card = shortCardOf("Next 30 days");
    expect(card).toHaveClass("short-card--short");
    expect(card.querySelector(".short-card__body")).toHaveAttribute("inert");
    // The tooltip says what the card is for.
    expect(open).toHaveAccessibleDescription("Safe to spend and your balance");
    expect(within(card).getByRole("tooltip")).toHaveTextContent("Safe to spend and your balance");

    await user.click(open);
    expect(card).not.toHaveClass("short-card--short");
    expect(card.querySelector(".short-card__body")).not.toHaveAttribute("inert");
    expect(screen.queryByRole("button", { name: "Show more of Next 30 days" })).toBeNull();
    // Still on Home: opening never navigates.
    expect(screen.getByRole("button", { name: "Customize Home" })).toBeInTheDocument();

    await user.click(within(card).getByRole("button", { name: "Show less of Next 30 days" }));
    expect(card).toHaveClass("short-card--short");
    expect(
      await screen.findByRole("button", { name: "Show more of Next 30 days" }),
    ).toBeInTheDocument();
  });

  it("Customize Home: Short / Full per card, All full, All short, and Reset", async () => {
    const user = userEvent.setup();
    await openHome();
    await user.click(screen.getByRole("button", { name: "Customize Home" }));
    const sheet = await screen.findByRole("dialog", { name: "Customize Home" });

    const next30 = within(sheet).getByRole("button", { name: "Short Next 30 days" });
    expect(next30).toHaveAttribute("aria-pressed", "true");
    expect(within(sheet).getByRole("button", { name: "Short Your money" })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    // Recent entries is a list, never a short card.
    expect(within(sheet).queryByRole("button", { name: "Short Recent entries" })).toBeNull();

    await user.click(next30);
    expect(next30).toHaveAttribute("aria-pressed", "false");
    expect(next30).toHaveTextContent("Full");
    await waitFor(async () => expect(await savedFull()).toEqual([...DEFAULT_FULL, "next30"]));
    expect(within(sheet).getByRole("status")).toHaveTextContent("Next 30 days is full");

    await user.click(within(sheet).getByRole("button", { name: "All full" }));
    await waitFor(async () => expect((await savedFull())?.length).toBe(DEFAULT_ORDER.length - 1));
    await user.click(within(sheet).getByRole("button", { name: "All short" }));
    await waitFor(async () => expect(await savedFull()).toEqual([]));
    await user.click(within(sheet).getByRole("button", { name: "Reset to the usual order" }));
    await waitFor(async () => expect(await savedFull()).toEqual(DEFAULT_FULL));

    await user.click(within(sheet).getByRole("button", { name: "Short Next 30 days" }));
    await user.click(within(sheet).getByRole("button", { name: "Done" }));
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "Show more of Next 30 days" })).toBeNull(),
    );
    expect(screen.getByRole("heading", { name: "Next 30 days" })).toBeInTheDocument();
  });

  it("a card turned full keeps its place in the one list (invariant 142)", async () => {
    const user = userEvent.setup();
    await openHome();
    await screen.findByRole("heading", { name: "Next 30 days" });
    const card = shortCardOf("Next 30 days");
    await user.click(screen.getByRole("button", { name: "Customize Home" }));
    const sheet = await screen.findByRole("dialog", { name: "Customize Home" });
    await user.click(within(sheet).getByRole("button", { name: "Short Next 30 days" }));
    await waitFor(() => expect(card).not.toHaveClass("short-card--short"));
    // The same element: switching never rebuilt the card.
    expect(shortCardOf("Next 30 days")).toBe(card);
  });

  it("a link to What matters to you lands on it open", async () => {
    await seedDefaults(db());
    installFakeApi({ session: readySession() });
    renderApp("/?focus=priorities");
    await screen.findByRole("region", { name: "What matters to you" }, { timeout: 4000 });
    expect(screen.queryByRole("button", { name: "Show more of What matters to you" })).toBeNull();
    expect(
      screen.getByRole("button", { name: "Show less of What matters to you" }),
    ).toBeInTheDocument();
    await userEvent
      .setup()
      .click(screen.getByRole("button", { name: "Show less of What matters to you" }));
    expect(
      await screen.findByRole("button", { name: "Show more of What matters to you" }),
    ).toBeInTheDocument();
  });

  it("a layout saved before short cards gets the usual; a new card starts short", () => {
    const old = normalizeLayout({ order: DEFAULT_ORDER, hidden: [] });
    expect(old.full).toEqual(DEFAULT_FULL);
    expect(isShort(old, "next30")).toBe(true);
    expect(isShort(old, "kept")).toBe(false);
    const mine = normalizeLayout({
      order: DEFAULT_ORDER,
      hidden: [],
      full: ["next30", "bogus", "next30"],
    });
    expect(mine.full).toEqual(["next30"]);
    expect(isShort(mine, "kept")).toBe(true);
  });

  it.each([390, 1440])("passes axe with short cards at %ipx", async (width) => {
    setViewportWidth(width);
    await openHome();
    await screen.findByRole("button", { name: "Show more of Next 30 days" });
    const main = document.querySelector(".pane--main") as HTMLElement;
    const results = await axe.run(main, { rules: { "color-contrast": { enabled: false } } });
    expect(results.violations).toEqual([]);
  });
});

import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { type Entry, openDb, seedDefaults } from "../../src/data/db.ts";
import { findCategories } from "../../src/features/categories/hints.ts";
import { installFakeApi, readySession } from "../fakeApi.ts";
import { renderApp } from "../render.tsx";

/** Find a category (owner, December 1, 2026: "a search bar ... a custom field"). */
const stamp = "2026-01-01T12:00:00Z";
function row(id: string, merchant: string): Entry {
  return {
    id,
    date: "2026-11-10",
    amount_cents: 2500,
    direction: "out",
    merchant,
    clean_description: merchant,
    raw_description: merchant,
    category_id: null,
    account_id: "acct-cash",
    source: "linked",
    receipt_id: null,
    import_id: null,
    is_transfer: false,
    transfer_pair_id: null,
    split_parent_id: null,
    is_recurring: false,
    created_at: stamp,
    updated_at: stamp,
  };
}

it("finds a category by name first, then by everyday words", () => {
  const cats = [
    { id: "cat-transport", name: "Transport" },
    { id: "cat-dining", name: "Dining" },
    { id: "cat-groceries", name: "Groceries" },
  ];
  expect(findCategories(cats, "din").map((c) => c.id)).toEqual(["cat-dining"]);
  expect(findCategories(cats, "lunch").map((c) => c.id)).toEqual(["cat-dining"]);
  expect(findCategories(cats, "gas")[0]?.id).toBe("cat-transport");
  expect(findCategories(cats, "")).toHaveLength(3);
  expect(findCategories(cats, "zzz")).toEqual([]);
});

it("narrows the tiles as the person types, and Enter sorts into the top one", async () => {
  const db = openDb("u1");
  await seedDefaults(db);
  await db.entries.add(row("e1", "EXAMPLE DHABA"));
  installFakeApi({ session: readySession() });
  const user = userEvent.setup();
  renderApp("/review");
  const search = await screen.findByRole("searchbox", { name: "Find a category" });
  await user.type(search, "lunch");
  const tiles = screen.getAllByRole("button").filter((b) => b.className.includes("review__tile"));
  expect(tiles.map((t) => t.getAttribute("aria-label") ?? t.textContent)).toEqual([
    "Dining",
    "Create “lunch”",
  ]);
  await user.keyboard("{Enter}");
  await waitFor(async () => expect((await db.entries.get("e1"))?.category_id).toBe("cat-dining"));
});

it("makes the person's own category from what they typed, and sorts into it", async () => {
  const db = openDb("u1");
  await seedDefaults(db);
  await db.entries.add(row("e1", "EXAMPLE TEMPLE GIFT"));
  installFakeApi({ session: readySession() });
  const user = userEvent.setup();
  renderApp("/review");
  const search = await screen.findByRole("searchbox", { name: "Find a category" });
  await user.type(search, "Temple");
  expect(screen.getByText("No match. Make it your own category.")).toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Create “Temple”" }));
  const sheet = await screen.findByRole("dialog");
  expect(within(sheet).getByRole("textbox", { name: /Name/ })).toHaveValue("Temple");
  await user.click(within(sheet).getByRole("button", { name: /^(Add|Save|Create)/ }));
  await waitFor(async () => {
    const made = (await db.categories.toArray()).find((c) => c.name === "Temple");
    expect(made).toBeTruthy();
    expect((await db.entries.get("e1"))?.category_id).toBe(made?.id);
  });
});

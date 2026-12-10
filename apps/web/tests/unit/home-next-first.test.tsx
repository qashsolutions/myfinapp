import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { type Entry, openDb, seedDefaults } from "../../src/data/db.ts";
import { todayIso } from "../../src/lib/format.ts";
import { installFakeApi, readySession } from "../fakeApi.ts";
import { renderApp } from "../render.tsx";

function rent(date: string): Entry {
  return {
    id: "rent1",
    date,
    amount_cents: 151424,
    direction: "out",
    merchant: "Oak Street Apts",
    clean_description: "OAK STREET APTS",
    raw_description: null,
    category_id: "cat-rent",
    account_id: "acct-cash",
    source: "manual",
    receipt_id: null,
    import_id: null,
    is_transfer: false,
    transfer_pair_id: null,
    split_parent_id: null,
    is_recurring: false,
    created_at: `${date}T00:00:00Z`,
    updated_at: `${date}T00:00:00Z`,
  };
}

/** One recommendation at the top of Home (owner, December 2, 2026; invariant 131). */
describe("Home leads with what to do", () => {
  it("rows to check come first, right under This month, and open Money in & out", async () => {
    const user = userEvent.setup();
    const db = openDb("u1");
    await seedDefaults(db);
    await db.entries.add(rent(`${todayIso().slice(0, 7)}-01`));
    installFakeApi({ session: readySession() });
    renderApp("/");
    const title = await screen.findByRole("heading", { name: "Check 1 row first" });
    const card = title.closest("section") as HTMLElement;
    expect(card).toHaveTextContent("They change what this month shows.");
    // Second in the main pane: straight after This month.
    const main = screen.getByRole("main");
    const cards = [
      ...main.querySelectorAll(".pane--main > section, .pane--main > a, .pane--main > div"),
    ];
    const at = cards.findIndex((el) => el.contains(card));
    expect(at).toBeGreaterThanOrEqual(0);
    expect(cards.slice(0, at).some((el) => /This month/.test(el.textContent ?? ""))).toBe(true);
    // What matters to you leads Home (December 9, 2026), then Your money (December 6, 2026),
    // then This month, then what to do.
    expect(cards.slice(0, at).filter((el) => (el.textContent ?? "").trim()).length).toBe(3);
    expect(
      cards.find((el) => (el.textContent ?? "").trim())?.querySelector("h2")?.textContent,
    ).toBe("What matters to you");
    expect(cards.slice(0, at).some((el) => /Your money/.test(el.textContent ?? ""))).toBe(true);
    await user.click(within(card).getByRole("button", { name: "Check them" }));
    expect(await screen.findByRole("heading", { name: "Money in & out" })).toBeInTheDocument();
  });
});

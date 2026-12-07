import { addDays, iso, parseDate } from "@stackd/rules/dates";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AppRoutes } from "../../src/app/routes.tsx";
import { ThemeProvider } from "../../src/app/ThemeProvider.tsx";
import { type Entry, openDb, type StackdDb, seedDefaults } from "../../src/data/db.ts";
import { addMonths, monthBounds } from "../../src/engine/bridge.ts";
import { SessionProvider } from "../../src/features/auth/useSession.tsx";
import { RangeStepper } from "../../src/features/ranges/RangePicker.tsx";
import { formatCents, formatMonth, todayIso } from "../../src/lib/format.ts";
import { amountsHidden, setAmountsHidden } from "../../src/lib/hideAmounts.ts";
import { installFakeApi, readySession } from "../fakeApi.ts";
import { renderApp } from "../render.tsx";

/**
 * After Monarch's November update (owner, December 7, 2026): Today back to this month, Hide
 * amounts, things done from search, a merchant's or category's months with the usual, and more
 * in the CSV (that last one in settings-data.test.tsx). Made-up entries.
 */
const stamp = "2026-01-01T12:00:00Z";
let n = 0;

function out(date: string, cents: number, merchant: string, category = "cat-dining"): Entry {
  n += 1;
  return {
    id: `e${n}`,
    date,
    amount_cents: cents,
    direction: "out",
    merchant,
    clean_description: merchant,
    raw_description: merchant,
    category_id: category,
    account_id: "acct-cash",
    source: "manual",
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

function renderAt(pathname: string, state: unknown) {
  return render(
    <ThemeProvider>
      <SessionProvider>
        <MemoryRouter initialEntries={[{ pathname, state }]}>
          <AppRoutes />
        </MemoryRouter>
      </SessionProvider>
    </ThemeProvider>,
  );
}

describe("After Monarch's November update", () => {
  let db: StackdDb;
  beforeEach(async () => {
    n = 0;
    db = openDb("u1");
    await seedDefaults(db);
    installFakeApi({ session: readySession() });
  });

  it("Today jumps back to this month; it shows only away from it", async () => {
    const user = userEvent.setup();
    renderApp("/money");
    const now = formatMonth(todayIso());
    expect(await screen.findByText(now)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Today" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Previous month" }));
    await user.click(screen.getByRole("button", { name: "Previous month" }));
    await waitFor(() => expect(screen.queryByText(now)).toBeNull());
    await user.click(screen.getByRole("button", { name: "Today" }));
    expect(await screen.findByText(now)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Today" })).toBeNull();
  });

  it("Today on a range goes back to the latest period", async () => {
    const onBack = vi.fn();
    const bounds = { back: 2, hasEarlier: true, label: "2024" } as never;
    const user = userEvent.setup();
    render(<RangeStepper bounds={bounds} onBack={onBack} />);
    await user.click(screen.getByRole("button", { name: "Today" }));
    expect(onBack).toHaveBeenCalledWith(0);
  });

  it("Hide amounts: every amount reads $•••, names stay, and it's this device's choice", async () => {
    await db.entries.add(out(todayIso(), 4217, "CORNER CAFE"));
    const user = userEvent.setup();
    const view = renderApp("/me/look");
    const sw = await screen.findByRole("switch", { name: /Hide amounts/ });
    await user.click(sw);
    expect(amountsHidden()).toBe(true);
    expect(localStorage.getItem("stackd.hide_amounts")).toBe("1");
    expect(formatCents(4217)).toBe("$•••");
    expect(formatCents(4217, "out")).toBe("−$•••");
    view.unmount();
    renderApp("/money?view=transactions");
    expect(await screen.findByText(/Corner Cafe|CORNER CAFE/)).toBeInTheDocument();
    expect(document.body.textContent).not.toContain("42.17");
    setAmountsHidden(false);
    expect(formatCents(4217)).toBe("$42.17");
  });

  it("search does it now: Hide or show amounts flips it without leaving the screen", async () => {
    const user = userEvent.setup();
    renderApp("/insights");
    await user.click(await screen.findByRole("button", { name: "Search" }));
    const dialog = await screen.findByRole("dialog", { name: "Search" });
    await user.type(within(dialog).getByRole("combobox", { name: "Search Qash" }), "hide amounts");
    await user.click(within(dialog).getByRole("option", { name: /Hide or show amounts/ }));
    expect(amountsHidden()).toBe(true);
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Insights");
    setAmountsHidden(false);
  });

  it("a merchant's months with the usual: whole months only, never this month", async () => {
    const month = await monthBounds(todayIso());
    const m = async (k: number, day = "10") =>
      `${(await addMonths(month.start, k)).slice(0, 8)}${day}`;
    // Data starts mid-month four months back: that month is partial and doesn't count.
    await db.entries.bulkAdd([
      out(await m(-4, "20"), 9000, "CORNER CAFE"),
      out(await m(-3), 3000, "CORNER CAFE"),
      out(await m(-3, "12"), 1000, "CORNER CAFE"),
      // two months back: nothing at the cafe, still a whole month (0)
      out(await m(-2), 500, "GROCER", "cat-groceries"),
      out(await m(-1), 2000, "CORNER CAFE"),
      out(iso(addDays(parseDate(todayIso()), 0)), 7000, "CORNER CAFE"),
    ]);
    renderAt("/search/entries", {
      match: { words: [], cents: null, merchant: "corner cafe" },
      title: "Corner Cafe",
    });
    const card = await screen.findByRole("group", { name: "By month" });
    // (4000 + 0 + 2000) / 3 whole months = 2000
    await waitFor(() => expect(card).toHaveTextContent("$20.00 a month"));
    expect(card).toHaveTextContent("From 3 whole months.");
    expect(within(card).getByRole("img").getAttribute("aria-label")).toContain(
      "Usual $20.00 a month.",
    );
  });

  it("a category's name on Money in & out opens its entries with the months", async () => {
    await db.entries.add(out(todayIso(), 2500, "CORNER CAFE"));
    const user = userEvent.setup();
    renderApp("/money");
    await user.click(await screen.findByRole("link", { name: "Dining" }));
    expect(await screen.findByRole("heading", { level: 1, name: "Dining" })).toBeVisible();
    const card = await screen.findByRole("group", { name: "By month" });
    expect(card).toHaveTextContent("Shows after one whole month here.");
  });
});

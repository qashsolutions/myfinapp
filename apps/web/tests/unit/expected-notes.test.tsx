/**
 * G.24 (owner, December 15, 2026): "It's expected" with a note on an above-usual flag, everyday
 * spending asks "Anything here to trim?" instead of "Try spending less", and Your four's colours
 * by the person's own ranges. Made-up merchants only.
 */
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { type Entry, openDb, seedDefaults } from "../../src/data/db.ts";
import { FourBars } from "../../src/features/four/FourParts.tsx";
import { DEFAULT_TARGETS, partTone } from "../../src/features/four/four.ts";
import type { FourView } from "../../src/features/four/useFourParts.ts";
import { EXPECTED_KEY } from "../../src/features/insights/expected.ts";
import { installFakeApi, readySession } from "../fakeApi.ts";
import { renderApp } from "../render.tsx";

const TODAY = new Date("2026-10-10T12:00:00");
const STAMP = "2026-10-01T00:00:00Z";

function entry(id: string, date: string, cents: number, category: string): Entry {
  return {
    id,
    date,
    amount_cents: cents,
    direction: "out",
    merchant: id,
    clean_description: id.toUpperCase(),
    raw_description: null,
    category_id: category,
    account_id: "acct-cash",
    source: "manual",
    receipt_id: null,
    import_id: null,
    is_transfer: false,
    transfer_pair_id: null,
    split_parent_id: null,
    is_recurring: false,
    created_at: STAMP,
    updated_at: STAMP,
  };
}

/** One category at $90 this month against $20 by now in each whole month before (usual $20). */
async function seed(category: string, label: string) {
  const db = openDb("u1");
  await seedDefaults(db);
  await db.entries.bulkAdd([
    entry(`${label} Oct`, "2026-10-03", 9000, category),
    entry(`${label} Sep`, "2026-09-05", 2000, category),
    entry(`${label} Aug`, "2026-08-01", 2000, category),
  ]);
  return db;
}

describe("It's expected, with a note", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(TODAY);
    installFakeApi({ session: readySession() });
  });
  afterEach(() => vi.useRealTimers());

  it("marking a category expected hides its flag everywhere; the note shows; Undo brings it back", async () => {
    const db = await seed("cat-zelle", "Pine Family");
    const user = userEvent.setup();
    renderApp("/your-money");
    const watch = await screen.findByRole("group", { name: "Watch out" }, { timeout: 5000 });
    await waitFor(() => expect(watch).toHaveTextContent("Zelle is above usual"));
    expect(watch).toHaveTextContent("$90.00 so far vs $20.00 usual.");
    // Not everyday spending: no trim question, and never a spend-less push.
    expect(watch).not.toHaveTextContent("Anything here to trim?");
    expect(within(watch).queryByRole("button", { name: "Try spending less" })).toBeNull();
    expect(within(watch).getByRole("button", { name: "See entries" })).toBeInTheDocument();

    await user.click(within(watch).getByRole("button", { name: "It's expected" }));
    const sheet = await screen.findByRole("dialog", { name: "It's expected" });
    await user.type(within(sheet).getByLabelText("Note (optional)"), "Law school, my daughter");
    await user.click(within(sheet).getByRole("button", { name: "Save" }));
    await waitFor(async () =>
      expect((await db.settings.get(EXPECTED_KEY))?.value).toEqual({
        "cat-zelle": { note: "Law school, my daughter", at: "2026-10-10" },
      }),
    );
    await waitFor(() => expect(watch).not.toHaveTextContent("Zelle is above usual"));

    renderApp("/money");
    const higher = await screen.findByRole("region", { name: "Running higher than usual" });
    const expected = await within(higher).findByRole("list", { name: "Expected" });
    expect(expected).toHaveTextContent("Zelle");
    expect(expected).toHaveTextContent("Law school, my daughter");
    expect(within(higher).queryByRole("button", { name: "It's expected, Zelle" })).toBeNull();

    await user.click(within(expected).getByRole("button", { name: "Undo, Zelle" }));
    await waitFor(async () => expect((await db.settings.get(EXPECTED_KEY))?.value).toEqual({}));
    await waitFor(
      () =>
        expect(
          within(higher).getByRole("button", { name: "It's expected, Zelle" }),
        ).toBeInTheDocument(),
      { timeout: 3000 },
    );
    expect(higher).toHaveTextContent("$90.00 so far, usually about $20.00 by now");
  });

  it("marks expected from Running higher than usual too, and Where it went says so", async () => {
    const db = await seed("cat-zelle", "Pine Family");
    const user = userEvent.setup();
    renderApp("/money");
    const higher = await screen.findByRole("region", { name: "Running higher than usual" });
    await user.click(await within(higher).findByRole("button", { name: "It's expected, Zelle" }));
    const sheet = await screen.findByRole("dialog", { name: "It's expected" });
    await user.type(within(sheet).getByLabelText("Note (optional)"), "Rent help");
    await user.click(within(sheet).getByRole("button", { name: "Save" }));
    await waitFor(async () =>
      expect((await db.settings.get(EXPECTED_KEY))?.value).toMatchObject({
        "cat-zelle": { note: "Rent help" },
      }),
    );

    localStorage.setItem("stackd.where.by", "category");
    renderApp("/where");
    const parts = await screen.findByRole("list", { name: "What it went to" }, { timeout: 5000 });
    await waitFor(() => expect(parts).toHaveTextContent("Expected · Rent help"));
    localStorage.removeItem("stackd.where.by");
  });

  it("everyday spending asks what to trim, and See entries opens this month's entries", async () => {
    await seed("cat-dining", "Maple Diner");
    const user = userEvent.setup();
    renderApp("/your-money");
    const watch = await screen.findByRole("group", { name: "Watch out" }, { timeout: 5000 });
    await waitFor(() => expect(watch).toHaveTextContent("Dining is above usual"));
    expect(watch).toHaveTextContent("$90.00 so far vs $20.00 usual.");
    expect(watch).toHaveTextContent("Anything here to trim?");
    expect(within(watch).getByRole("button", { name: "It's fine" })).toBeInTheDocument();
    expect(within(watch).queryByRole("button", { name: "It's expected" })).toBeNull();

    await user.click(within(watch).getByRole("button", { name: "See entries" }));
    await screen.findByRole("heading", { name: "Dining", level: 1 });
    await waitFor(() => expect(screen.getByText("Maple Diner Oct")).toBeInTheDocument());
    expect(screen.queryByText("Maple Diner Sep")).toBeNull();
  });

  it("It's fine on everyday spending is the same expected mark", async () => {
    const db = await seed("cat-dining", "Maple Diner");
    const user = userEvent.setup();
    renderApp("/your-money");
    const watch = await screen.findByRole("group", { name: "Watch out" }, { timeout: 5000 });
    await user.click(await within(watch).findByRole("button", { name: "It's fine" }));
    const sheet = await screen.findByRole("dialog", { name: "It's expected" });
    await user.click(within(sheet).getByRole("button", { name: "Save" }));
    await waitFor(async () =>
      expect((await db.settings.get(EXPECTED_KEY))?.value).toEqual({
        "cat-dining": { note: "", at: "2026-10-10" },
      }),
    );
    await waitFor(() => expect(watch).not.toHaveTextContent("Dining is above usual"));
  });
});

describe("Your four's colours (owner's rule, December 15, 2026)", () => {
  const T = DEFAULT_TARGETS;

  it("Fixed: below the range green, inside it amber (both ends), above it red", () => {
    expect(partTone("fixed", 4999, T.fixed, 0)).toBe("good");
    expect(partTone("fixed", 5000, T.fixed, 0)).toBe("warn");
    expect(partTone("fixed", 6000, T.fixed, 0)).toBe("warn");
    expect(partTone("fixed", 6001, T.fixed, 0)).toBe("bad");
  });

  it("follows the person's own range: 40–45%", () => {
    const own = { low: 4000, high: 4500 };
    expect(partTone("fixed", 3999, own, 0)).toBe("good");
    expect(partTone("fixed", 4000, own, 0)).toBe("warn");
    expect(partTone("fixed", 4500, own, 0)).toBe("warn");
    expect(partTone("fixed", 4501, own, 0)).toBe("bad");
    expect(partTone("savings", 3999, own, 0)).toBe("warn");
    expect(partTone("savings", 4000, own, 0)).toBe("good");
    expect(partTone("investing", 4500, own, 0)).toBe("good");
  });

  it("Savings and Investing: below their low amber, at or above green", () => {
    expect(partTone("savings", 999, T.savings, 0)).toBe("warn");
    expect(partTone("savings", 1000, T.savings, 0)).toBe("good");
    expect(partTone("investing", 1499, T.investing, 0)).toBe("warn");
    expect(partTone("investing", 1500, T.investing, 0)).toBe("good");
    expect(partTone("investing", 9000, T.investing, 0)).toBe("good");
  });

  it("Guilt-free is red only when money left for fun is below $0", () => {
    expect(partTone("guilt", 9000, T.guilt, 0)).toBe("plain");
    expect(partTone("guilt", 9000, T.guilt, 1)).toBe("plain");
    expect(partTone("guilt", 100, T.guilt, -1)).toBe("bad");
    expect(partTone("guilt", null, T.guilt, null)).toBe("plain");
    expect(partTone("fixed", null, T.fixed, null)).toBe("plain");
  });

  it("the card leads with Fixed's share and colours each part", () => {
    const view: FourView = {
      parts: [
        { id: "fixed", label: "Fixed", cents: 224000, shareBps: 5600, tone: "warn" },
        { id: "savings", label: "Savings", cents: 8000, shareBps: 200, tone: "warn" },
        { id: "investing", label: "Investing", cents: 60000, shareBps: 1500, tone: "good" },
        { id: "guilt", label: "Guilt-free", cents: 120000, shareBps: 3000, tone: "bad" },
      ],
      hasPay: true,
      unsortedInCents: 0,
      movedToSavingsCents: 0,
      jarCents: 0,
      unsortedCents: 0,
      leftCents: -12000,
      targets: T,
    };
    const { container } = render(<FourBars view={view} />);
    expect(screen.getByText("Fixed used 56% of your pay.")).toBeInTheDocument();
    const shares = [...container.querySelectorAll(".four__share")].map((s) => s.className);
    expect(shares).toEqual([
      "four__share four--warn",
      "four__share four--warn",
      "four__share four--good",
      "four__share four--bad",
    ]);
    expect(container).toHaveTextContent("$120.00 past your pay");
  });

  it("no headline without pay", () => {
    const view: FourView = {
      parts: [{ id: "fixed", label: "Fixed", cents: 224000, shareBps: null, tone: "plain" }],
      hasPay: false,
      unsortedInCents: 0,
      movedToSavingsCents: 0,
      jarCents: 0,
      unsortedCents: 0,
      leftCents: null,
      targets: T,
    };
    render(<FourBars view={view} />);
    expect(screen.queryByText(/Fixed used/)).toBeNull();
  });
});

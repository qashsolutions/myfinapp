import { screen, waitFor } from "@testing-library/react";
import type { Account, Entry } from "../../src/data/db.ts";
import { openDb, seedDefaults } from "../../src/data/db.ts";
import { HOME_CARDS } from "../../src/features/home/homeLayout.ts";
import { homeCardSource, type SourceFacts } from "../../src/features/period/sources.ts";
import { installFakeApi, readySession } from "../fakeApi.ts";
import { renderApp } from "../render.tsx";

const TODAY = new Date("2026-12-14T12:00:00");
const chase: Account = {
  id: "a1",
  label: "Chase",
  type: "checking",
  last4: "7560",
  institution: null,
  currency: "USD",
  created_at: "2026-10-01T00:00:00Z",
};

function row(id: string, date: string, account = "a1"): Entry {
  return {
    id,
    date,
    amount_cents: 1000,
    direction: "out",
    merchant: id,
    clean_description: id,
    raw_description: null,
    category_id: "cat-groceries",
    account_id: account,
    source: "import",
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

const facts: SourceFacts = {
  today: "2026-12-14",
  month: { start: "2026-12-01", end: "2026-12-31" },
  monthEntries: [row("a", "2026-12-03"), row("b", "2026-12-10", "cash")],
  recent: [row("a", "2026-12-03"), row("c", "2026-12-12")],
  accounts: new Map([
    [chase.id, chase],
    ["cash", { ...chase, id: "cash", label: "Cash", last4: null }],
  ]),
  forecastAccount: chase,
  anchor: {
    id: "x",
    account_id: "a1",
    as_of: "2026-12-12",
    balance_cents: 0,
    source: "linked",
    created_at: "2026-12-12T00:00:00Z",
  },
};

describe("Every Home card says where its numbers come from and when (December 14, 2026)", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(TODAY);
  });
  afterEach(() => vi.useRealTimers());

  it("gives every card a line but the setup steps and the answer (which has its own)", () => {
    for (const [id] of HOME_CARDS) {
      const line = homeCardSource(id, facts);
      if (id === "setup" || id === "kept") expect(line, id).toBeNull();
      else expect(line, id).toMatch(/\.$/);
    }
    expect(homeCardSource("where", facts)).toBe("Dec 1 – Dec 14. From Cash and Chase ••7560.");
    expect(homeCardSource("recent", facts)).toBe("Newest Dec 12. From Chase ••7560.");
    expect(homeCardSource("next30", facts)).toBe("Balance from Chase ••7560, Dec 12. An estimate.");
    expect(homeCardSource("month_review", facts)).toBe("Nov 1 – Nov 30.");
    expect(homeCardSource("worth", facts)).toBe("From your accounts and debts. As of Dec 14.");
  });

  it("draws the line, small and grey, under Recent entries on Home", async () => {
    const db = openDb("u1");
    await seedDefaults(db);
    await db.entries.add(row("e1", "2026-12-12", "acct-cash"));
    installFakeApi({ session: readySession() });
    renderApp("/");
    const heading = await screen.findByRole("heading", { name: "Recent entries" });
    const section = heading.closest("section") as HTMLElement;
    await waitFor(() =>
      expect(section.querySelector(".card-source")).toHaveTextContent("Newest Dec 12. From Cash."),
    );
  });
});

import { openDb, seedDefaults } from "../../src/data/db.ts";
import { DEFAULT_CATEGORIES } from "../../src/data/defaults.ts";
import {
  checkName,
  createCategory,
  mergeSameNames,
  sameName,
} from "../../src/features/categories/categories.ts";
import { findCategories } from "../../src/features/categories/hints.ts";

// Invariant 127: one category per name, whatever the case or a plural "s".
describe("one category per name (December 1, 2026)", () => {
  it("reads case and a trailing s as the same name", () => {
    expect(sameName("subscription", "Subscriptions")).toBe(true);
    expect(sameName("HOTEL", "hotel")).toBe(true);
    expect(sameName("City  Tax", "city tax")).toBe(true);
    expect(sameName("Gas", "Ga")).toBe(false);
    expect(sameName("Hotel", "Hostel")).toBe(false);
  });

  it("refuses a new name that only differs by case or a plural", () => {
    expect(checkName("subscription", "expense", DEFAULT_CATEGORIES)).toEqual({
      problem: "taken",
    });
    expect(checkName("GROCERY", "expense", DEFAULT_CATEGORIES)).toEqual({ problem: "taken" });
  });

  it("merges existing look-alikes into the built-in one, keeping every entry", async () => {
    const db = openDb("u1");
    await seedDefaults(db);
    // Made before the check, or synced from another device.
    await db.categories.bulkAdd([
      {
        id: "own-1",
        name: "subscription",
        kind: "expense",
        bucket: "want",
        is_default: false,
        sort: 900,
      },
      { id: "own-2", name: "Hotel", kind: "expense", bucket: "want", is_default: false, sort: 910 },
      {
        id: "own-3",
        name: "hotels",
        kind: "expense",
        bucket: "want",
        is_default: false,
        sort: 920,
      },
      { id: "own-4", name: "HOTEL", kind: "income", bucket: null, is_default: false, sort: 930 },
    ]);
    const base = {
      date: "2026-11-05",
      amount_cents: 500,
      direction: "out" as const,
      merchant: "X",
      clean_description: "X",
      raw_description: null,
      account_id: "acct-cash",
      source: "manual" as const,
      receipt_id: null,
      import_id: null,
      is_transfer: false,
      transfer_pair_id: null,
      split_parent_id: null,
      is_recurring: false,
      created_at: "2026-11-05T00:00:00Z",
      updated_at: "2026-11-05T00:00:00Z",
    };
    await db.entries.bulkAdd([
      { ...base, id: "e1", category_id: "own-1" },
      { ...base, id: "e2", category_id: "own-3" },
    ]);

    expect(await mergeSameNames(db)).toBe(2);

    const ids = (await db.categories.toArray()).map((c) => c.id);
    expect(ids).not.toContain("own-1");
    expect(ids).not.toContain("own-3");
    expect(ids).toContain("own-2");
    // Money in and money out are separate lists.
    expect(ids).toContain("own-4");
    expect((await db.entries.get("e1"))?.category_id).toBe("cat-subscriptions");
    expect((await db.entries.get("e2"))?.category_id).toBe("own-2");
    // Running it again changes nothing.
    expect(await mergeSameNames(db)).toBe(0);
  });

  it("never makes a look-alike from the search box", async () => {
    const db = openDb("u1");
    await seedDefaults(db);
    await expect(
      createCategory(db, { name: "Subscription", kind: "expense", bucket: "want" }),
    ).rejects.toThrow("taken");
  });

  it("finds Groceries for snacks", () => {
    const found = findCategories(DEFAULT_CATEGORIES, "snacks").map((c) => c.id);
    expect(found[0]).toBe("cat-groceries");
  });
});

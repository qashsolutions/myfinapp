/**
 * Split by items (owner, December 5, 2026; Monarch reads Costco receipts): items read from the
 * receipt text on the device, a category each, tax spread by `splits.itemize`, the charge split
 * into parts that add up exactly. Values worked out by hand.
 */
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { type Entry, openDb, seedDefaults } from "../../src/data/db.ts";
import { itemShares } from "../../src/features/entries/itemSplit.ts";
import { parseItems } from "../../src/features/receipts/ocr/items.ts";
import { installFakeApi, readySession } from "../fakeApi.ts";
import { renderApp } from "../render.tsx";

const RECEIPT = `COSTCO WHOLESALE
#1234 SOMEWHERE
1234567 KS WATER 4.99 A
88821 PAPER TOWELS 10.00
SUBTOTAL 14.99
TAX 1.01
TOTAL 16.00
VISA 16.00
CHANGE 0.00`;

describe("parseItems", () => {
  it("keeps item lines, drops the item number, and skips totals, tax and payment", () => {
    expect(parseItems(RECEIPT)).toEqual([
      { name: "KS WATER", price: "4.99" },
      { name: "PAPER TOWELS", price: "10.00" },
    ]);
    expect(parseItems(null)).toEqual([]);
  });
});

const ORDER = `Your order has shipped
Arrives Thursday
USB-C cable, 2 pack
Qty: 1
$12.99
Sold by: Some Store
Kitchen towels
Quantity 2
$8.50
Order total: $23.62`;

describe("parseItems on a pasted order", () => {
  it("takes a name, skips Qty and seller lines, and pairs it with the price under it", () => {
    expect(parseItems(ORDER)).toEqual([
      { name: "USB-C cable, 2 pack", price: "12.99" },
      { name: "Kitchen towels", price: "8.50" },
    ]);
  });
});

describe("itemShares", () => {
  it("spreads tax over the items exactly, the odd cent to the kept category", async () => {
    // 4.99 + 10.00 = 14.99 of 16.00: 1.01 extra. ⌊101 × 499 ÷ 1499⌋ = 33, ⌊101 × 1000 ÷ 1499⌋ = 67,
    // 1 left to groceries: groceries 5.33, shopping 10.67, 16.00 in all.
    const result = await itemShares(
      [
        { cents: 499, category: "cat-groceries" },
        { cents: 1000, category: "cat-shopping" },
      ],
      1600,
      "cat-groceries",
    );
    if ("error" in result) throw new Error(result.error);
    expect(Object.fromEntries(result.shares)).toEqual({
      "cat-groceries": 533,
      "cat-shopping": 1067,
    });
    expect(
      await itemShares([{ cents: 2000, category: "cat-groceries" }], 1600, "cat-groceries"),
    ).toEqual({
      error: "too_much",
    });
  });
});

describe("Paste an order", () => {
  it("reads pasted order text into items", async () => {
    const user = userEvent.setup();
    const db = openDb("u1");
    await seedDefaults(db);
    await db.entries.add({
      id: "o1",
      date: "2026-10-05",
      amount_cents: 2362,
      direction: "out",
      merchant: "Online store",
      clean_description: "ONLINE STORE",
      raw_description: null,
      category_id: "cat-shopping",
      account_id: "acct-cash",
      source: "manual",
      receipt_id: null,
      import_id: null,
      is_transfer: false,
      transfer_pair_id: null,
      split_parent_id: null,
      is_recurring: false,
      created_at: "2026-10-05T10:00:00Z",
      updated_at: "2026-10-05T10:00:00Z",
    } as Entry);
    installFakeApi({ session: readySession() });
    renderApp("/entries/o1/items");
    await user.click(await screen.findByRole("button", { name: "Paste an order" }));
    await user.click(screen.getByLabelText("The order or receipt text"));
    await user.paste(ORDER);
    await user.click(screen.getByRole("button", { name: "Read the items" }));
    expect(await screen.findByText("2 items read from the receipt. Check each one.")).toBeTruthy();
    expect(screen.getByRole("textbox", { name: "Item 1 name" })).toHaveValue("USB-C cable, 2 pack");
    // 12.99 + 8.50 = 21.49 of 23.62: 2.13 of tax and the rest
    await waitFor(() =>
      expect(screen.getByRole("status")).toHaveTextContent(
        "Items $21.49 · tax and the rest $2.13, spread over them",
      ),
    );
  });
});

describe("Split by items screen", () => {
  it("reads the receipt, takes a category per item, and splits the charge", async () => {
    const user = userEvent.setup();
    const db = openDb("u1");
    await seedDefaults(db);
    await db.receipts.add({
      id: "rc1",
      entry_id: "e1",
      file_id: null,
      status: "attached",
      purge_after: null,
      purged_at: null,
      ocr_text: RECEIPT,
      created_at: "2026-10-05T10:00:00Z",
      updated_at: "2026-10-05T10:00:00Z",
    } as never);
    await db.entries.add({
      id: "e1",
      date: "2026-10-05",
      amount_cents: 1600,
      direction: "out",
      merchant: "Costco",
      clean_description: "COSTCO",
      raw_description: null,
      category_id: "cat-groceries",
      account_id: "acct-cash",
      source: "manual",
      receipt_id: "rc1",
      import_id: null,
      is_transfer: false,
      transfer_pair_id: null,
      split_parent_id: null,
      is_recurring: false,
      created_at: "2026-10-05T10:00:00Z",
      updated_at: "2026-10-05T10:00:00Z",
    } as Entry);
    installFakeApi({ session: readySession() });
    renderApp("/entries/e1/items");
    expect(await screen.findByText("2 items read from the receipt. Check each one.")).toBeTruthy();
    await user.selectOptions(
      screen.getByRole("combobox", { name: "Item 1 category" }),
      "cat-groceries",
    );
    await user.selectOptions(
      screen.getByRole("combobox", { name: "Item 2 category" }),
      "cat-shopping",
    );
    await waitFor(() =>
      expect(screen.getByRole("status")).toHaveTextContent(
        "Items $14.99 · tax and the rest $1.01, spread over them",
      ),
    );
    await user.click(screen.getByRole("button", { name: "Split into 2 categories" }));
    await waitFor(async () => expect((await db.entries.get("e1"))?.amount_cents).toBe(533));
    const parts = (await db.entries.toArray()).filter((e) => e.split_parent_id === "e1");
    expect(parts.map((p) => [p.category_id, p.amount_cents])).toEqual([["cat-shopping", 1067]]);
  });
});

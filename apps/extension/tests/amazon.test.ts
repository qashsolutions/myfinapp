import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  hashOrderNumber,
  MAX_NAME,
  readCents,
  readDate,
  readOrders,
  readReturn,
} from "../src/amazon.ts";

/**
 * Qash Orders reads made-up Amazon pages (December 7, 2026): when, how much and what was bought,
 * by the visible words. Never a name, an address, a card or the order number itself.
 */
function page(name: string): Document {
  return new DOMParser().parseFromString(
    readFileSync(join(__dirname, "fixtures", name), "utf8"),
    "text/html",
  );
}

describe("reading Amazon orders", () => {
  it("the list: each order's date, total and items; a damaged one is passed over", () => {
    const orders = readOrders(page("order-list.html"));
    expect(orders).toEqual([
      {
        id: `amazon:${hashOrderNumber("111-1234567-7654321")}`,
        store: "amazon",
        ordered_on: "2026-12-03",
        total_cents: 5497,
        items: [
          { name: "Made-up Kitchen Sponges, 12 Pack", cents: null },
          { name: "Made-up USB-C Cable, 6 ft", cents: null },
        ],
        returned: null,
      },
      {
        id: `amazon:${hashOrderNumber("D01-7654321-1234567")}`,
        store: "amazon",
        ordered_on: "2026-11-28",
        total_cents: 499,
        items: [{ name: "Made-up Ebook Title", cents: null }],
        returned: null,
      },
      {
        id: `amazon:${hashOrderNumber("111-2222222-3333333")}`,
        store: "amazon",
        ordered_on: "2026-11-20",
        total_cents: 1022,
        items: [{ name: "Made-up Phone Case, Blue", cents: null }],
        returned: "started",
      },
      {
        id: `amazon:${hashOrderNumber("111-4444444-5555555")}`,
        store: "amazon",
        ordered_on: "2026-11-10",
        total_cents: 2000,
        items: [{ name: "Made-up Desk Mat", cents: null }],
        returned: "refunded",
      },
    ]);
  });

  it("one order's details: each item's price, the grand total, and the same id as the list", () => {
    const [order] = readOrders(page("order-details.html"));
    expect(order).toEqual({
      id: `amazon:${hashOrderNumber("111-1234567-7654321")}`,
      store: "amazon",
      ordered_on: "2026-12-03",
      total_cents: 5497,
      items: [
        { name: "Made-up Kitchen Sponges, 12 Pack", cents: 1299 },
        { name: "Made-up USB-C Cable, 6 ft", cents: 103400 },
      ],
      returned: null,
    });
  });

  it("nothing about the person is ever read", () => {
    const text = JSON.stringify([
      ...readOrders(page("order-list.html")),
      ...readOrders(page("order-details.html")),
    ]);
    for (const w of ["Pat", "Example", "Lane", "Springfield", "62701", "Visa", "0000", "7654321"])
      expect(text, w).not.toContain(w);
  });

  it("a return: Amazon's own words, a refund first; the return window and button are neither", () => {
    expect(readReturn("Return started Drop off by Dec 9")).toBe("started");
    expect(readReturn("Return complete Refund issued")).toBe("refunded");
    expect(readReturn("Your return is received. Refunded $4.00")).toBe("refunded");
    expect(readReturn("Return window closed on Jan 4 Return or replace items")).toBeNull();
    expect(readReturn("Delivered December 5")).toBeNull();
  });

  it("dates and amounts: only whole, real ones", () => {
    expect(readDate("December 3, 2026")).toBe("2026-12-03");
    expect(readDate("Smarch 3, 2026")).toBeNull();
    expect(readDate("December 3")).toBeNull();
    expect(readDate("December 0, 2026")).toBeNull();
    expect(readCents("$1,234.50")).toBe(123450);
    expect(readCents("$12")).toBeNull();
    expect(readCents("12.50")).toBeNull();
    expect(readCents("$0.99 off")).toBe(99);
  });

  it("an empty, a foreign or a hostile page gives nothing, never a throw", () => {
    const parse = (html: string) => new DOMParser().parseFromString(html, "text/html");
    expect(readOrders(parse("<p>Your Orders</p>"))).toEqual([]);
    expect(readOrders(parse("<span>Order placed</span><span>soon</span>"))).toEqual([]);
    const long = "x".repeat(5000);
    const [o] = readOrders(
      parse(
        `<div><span>Order placed</span><span>May 1, 2026</span><span>Total</span><span>$1.00</span><span>Order # 111-1111111-1111111</span><a href="/dp/A">${long}<script>x</script></a></div>`,
      ),
    );
    expect(o?.items[0]?.name.length).toBe(MAX_NAME);
  });
});

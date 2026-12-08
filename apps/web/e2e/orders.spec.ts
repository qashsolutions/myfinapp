import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";
import { isoInDays, readyAccount } from "./helpers.ts";

/**
 * Qash Orders end to end (December 7, 2026): the extension's real built scripts in Chrome. Its
 * Amazon script reads a made-up Your Orders page (served for www.amazon.com by the test, with
 * the dates moved to this week); its bridge hands the order to the Qash tab; the app keeps it,
 * matches the card charge and starts Split by items from the order. The extension's storage is
 * a stand-in shared through the test (Chrome no longer loads unpacked extensions under test).
 * Nothing is sent anywhere.
 */
const EXT = join(dirname(fileURLToPath(import.meta.url)), "../../extension");

function ordersPage(): string {
  const [y, m, d] = isoInDays(-4).split("-").map(Number) as [number, number, number];
  const months = [
    "January",
    "February",
    "March",
    "April",
    "May",
    "June",
    "July",
    "August",
    "September",
    "October",
    "November",
    "December",
  ];
  const placed = `${months[m - 1]} ${d}, ${y}`;
  return readFileSync(join(EXT, "tests/fixtures/order-list.html"), "utf8")
    .replace("December 3, 2026", placed)
    .replace("November 28, 2026", placed);
}

test.beforeAll(() => {
  execFileSync("pnpm", ["build"], { cwd: EXT });
});

test("@phone Qash Orders: read on Amazon, handed to the Qash tab, matched, split by its items", async ({
  context,
  page,
}) => {
  // The extension's storage: one place for both of its scripts, as in a browser.
  let stored: Record<string, unknown> = {};
  await context.exposeFunction("__extGet", () => stored);
  await context.exposeFunction("__extSet", (items: Record<string, unknown>) => {
    stored = { ...stored, ...items };
  });
  const chromeStub = `window.chrome = { storage: { local: {
      get: (k, cb) => window.__extGet().then((v) => cb(v)),
      set: (items, cb) => window.__extSet(items).then(() => cb && cb()),
  } } };`;
  const amazonJs = readFileSync(join(EXT, "dist/amazon.js"), "utf8");
  const bridgeJs = readFileSync(join(EXT, "dist/bridge.js"), "utf8");
  const sent: string[] = [];
  page.on("request", (r) => {
    sent.push(r.url());
    const body = r.postData();
    if (body) sent.push(body);
  });

  // The person's card charge for the order, two days after it was placed.
  await readyAccount(page, "orders");
  await page.goto("/import");
  const csv = [
    "Posting Date,Description,Amount",
    `${isoInDays(-2)},AMAZON MKTPL*AB12CD,-54.97`,
    `${isoInDays(-1)},CORNER MKT,-12.00`,
    "",
  ].join("\n");
  await page
    .getByLabel(/Choose a statement file/)
    .setInputFiles({ name: "card.csv", mimeType: "text/csv", buffer: Buffer.from(csv) });
  await page.getByRole("button", { name: "+ New account" }).click();
  await page.getByLabel("Account name").fill("Shopping card");
  await page.getByRole("button", { name: "Add account" }).click();
  await page.getByRole("button", { name: "Read file" }).click();
  await page.getByRole("button", { name: "Looks right" }).click();
  await page.getByRole("button", { name: "Import 2 transactions" }).click();
  await expect(page.getByText("AMAZON MKTPL*AB12CD").first()).toBeVisible();

  // On Amazon, in another tab: the extension reads Your Orders.
  const amazon = await context.newPage();
  await amazon.route("https://www.amazon.com/**", (route) =>
    route.fulfill({ contentType: "text/html", body: ordersPage() }),
  );
  await amazon.goto("https://www.amazon.com/your-orders/orders");
  await amazon.evaluate(chromeStub);
  await amazon.evaluate(amazonJs);
  // Four readable orders (one with a return started, one refunded); the damaged one never.
  await expect.poll(() => Object.keys((stored.orders as object) ?? {}).length).toBe(4);
  await amazon.close();

  // Back on the Qash tab: the bridge hands the orders over; the app keeps them and says which.
  await page.goto("/me/orders");
  await page.evaluate(chromeStub);
  await page.evaluate(bridgeJs);
  const summary = page.getByRole("group", { name: "Your store orders" });
  await expect(summary).toContainText("4 orders, 1 matched to a charge.");
  // This month at a glance, from the orders alone; above the rest.
  const glance = page.getByRole("group", { name: "Amazon this month" });
  await expect(glance).toContainText("this month");
  await expect(glance.getByRole("img")).toBeVisible();
  // Where the Amazon money went: a list page gives no item prices, so two items stay unsorted.
  const where = page.getByRole("group", { name: "Where your Amazon money went" });
  await expect(where).toContainText("at Amazon, last 90 days.");
  await expect(where).toContainText("Not sorted yet");
  await expect.poll(() => Object.keys((stored.orders as object) ?? {}).length).toBe(0);

  // The matched charge splits by the order's items.
  await page
    .getByRole("button", { name: /Amazon .* matched/ })
    .first()
    .click();
  await page.getByRole("link", { name: "Split by your Amazon order · 2 items" }).click();
  await expect(page.getByText("2 items from your Amazon order. Check each one.")).toBeVisible();
  await expect(page.getByLabel("Item 1 name")).toHaveValue("Made-up Kitchen Sponges, 12 Pack");

  // Nothing about the orders went anywhere: no request names them or Amazon.
  for (const word of ["Sponges", "USB-C", "Made-up", "amazon:"])
    expect(
      sent.filter((s) => s.includes(word) && !s.startsWith("https://www.amazon.com")),
      word,
    ).toEqual([]);
});

import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { openDb, seedDefaults } from "../../src/data/db.ts";
import { progressText } from "../../src/features/bills/YourCards.tsx";
import { installFakeApi, readySession } from "../fakeApi.ts";
import { renderApp } from "../render.tsx";

/**
 * Balances now? (owner, November 30, 2026): a card added by hand and not linked asks once a
 * month for its balance; Same keeps it and still counts; the history feeds "down $X since …".
 */
it("asks for last month's balances, saves the new one, and stops asking this month", async () => {
  const db = openDb("u1");
  await seedDefaults(db);
  const old = "2020-01-15T12:00:00Z"; // midday: the 15th in any US time zone
  await db.debts.bulkAdd([
    {
      id: "a",
      label: "Card A",
      balance_cents: 500000,
      apr_bps: 2400,
      min_payment_cents: 15000,
      kind: "card",
      payee: "EXAMPLE",
      created_at: old,
      updated_at: old,
    },
    {
      id: "b",
      label: "Card B",
      balance_cents: 90000,
      apr_bps: 1900,
      min_payment_cents: 5000,
      kind: "card",
      created_at: old,
      updated_at: old,
    },
  ]);
  installFakeApi({ session: readySession() });
  const user = userEvent.setup();
  renderApp("/bills?tab=debt");
  const list = await screen.findByRole("list", { name: "Balances to update" });
  // Nothing typed: Save says what's missing (never a dead button).
  await user.click(within(list).getAllByRole("button", { name: "Save" })[0] as HTMLElement);
  expect(screen.getByRole("alert")).toHaveTextContent("Enter Card A's balance, like 2,400.");
  await user.type(within(list).getByRole("textbox", { name: "Card A balance now" }), "4200");
  await user.click(within(list).getAllByRole("button", { name: "Save" })[0] as HTMLElement);
  // Card A is done, so Card B's row is the one left.
  await waitFor(() =>
    expect(within(list).queryByRole("textbox", { name: "Card A balance now" })).toBeNull(),
  );
  await user.click(within(list).getByRole("button", { name: "Same" }));
  await waitFor(() =>
    expect(screen.queryByRole("list", { name: "Balances to update" })).not.toBeInTheDocument(),
  );
  const a = await db.debts.get("a");
  expect(a?.balance_cents).toBe(420000);
  expect(a?.balances?.map((b) => b.cents)).toEqual([500000, 420000]);
  expect(a?.balances?.[0]?.date).toBe("2020-01-15");
  expect(progressText(a?.balances)).toBe(" · down $800.00 since January");
  const b = await db.debts.get("b");
  expect(b?.balance_cents).toBe(90000);
  expect(b?.balances?.map((x) => x.cents)).toEqual([90000, 90000]);
});

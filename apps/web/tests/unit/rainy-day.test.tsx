import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { openDb, seedDefaults } from "../../src/data/db.ts";
import { installFakeApi, readySession } from "../fakeApi.ts";
import { renderApp } from "../render.tsx";

/**
 * Rainy day funds (owner, December 1, 2026: "we only guide and coach, finally they decide"):
 * Qash suggests three small jars with a starting amount; the person changes either before
 * anything is made, and Not now hides the card for 30 days. It lives on Goals; Home folds it
 * into What matters to you (December 10, 2026).
 */
it("starts a jar with the person's own amount, then shows it as started", async () => {
  const db = openDb("u1");
  await seedDefaults(db);
  installFakeApi({ session: readySession() });
  const user = userEvent.setup();
  renderApp("/goals");
  const card = await screen.findByRole("region", { name: "Rainy day funds" });
  const row = within(within(card).getByRole("list", { name: "Rainy day funds" }))
    .getAllByRole("listitem")
    .find((li) => li.textContent?.includes("Car repair")) as HTMLElement;
  await user.click(within(row).getByRole("button", { name: "Start" }));
  const sheet = await screen.findByRole("dialog", { name: "Start Car repair" });
  // Suggested first and picked: $50.00 a month toward $1,000.00.
  expect(within(sheet).getByRole("radio", { name: "$50.00" })).toBeChecked();
  expect(within(sheet).getByRole("radio", { name: "$1,000.00" })).toBeChecked();
  // Their own amount instead.
  const own = within(sheet).getAllByRole("textbox", { name: "Or your own" })[0] as HTMLElement;
  await user.type(own, "40");
  await user.click(within(sheet).getAllByRole("button", { name: "Use" })[0] as HTMLElement);
  await user.click(within(sheet).getByRole("button", { name: "Start Car repair" }));
  await waitFor(async () => expect(await db.goals.count()).toBe(1));
  expect((await db.goals.toArray())[0]).toMatchObject({
    kind: "save",
    title: "Car repair",
    target_cents: 100000,
    per_period_cents: 4000,
    cadence: "monthly",
    status: "active",
  });
  // The first jar turns the Goals tab into its list, which draws the card again.
  await waitFor(() => {
    const again = within(screen.getByRole("list", { name: "Rainy day funds" }))
      .getAllByRole("listitem")
      .find((li) => li.textContent?.includes("Car repair")) as HTMLElement;
    expect(within(again).getByRole("link", { name: "Started" })).toBeInTheDocument();
  });
});

it("Not now hides the card for 30 days", async () => {
  const db = openDb("u1");
  await seedDefaults(db);
  installFakeApi({ session: readySession() });
  const user = userEvent.setup();
  renderApp("/goals");
  const card = await screen.findByRole("region", { name: "Rainy day funds" });
  await user.click(within(card).getByRole("button", { name: "Not now" }));
  await waitFor(() =>
    expect(screen.queryByRole("region", { name: "Rainy day funds" })).not.toBeInTheDocument(),
  );
  const until = (await db.settings.get("rainy_day.hidden_until"))?.value as string;
  expect(until > new Date().toISOString().slice(0, 10)).toBe(true);
});

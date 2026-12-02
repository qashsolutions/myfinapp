import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { openDb, seedDefaults } from "../../src/data/db.ts";
import { installFakeApi, readySession } from "../fakeApi.ts";
import { renderApp } from "../render.tsx";

describe("Make Qash yours (owner, October 20, 2026: choices, not a wizard)", () => {
  it("lists seven optional steps; what's already done shows as done", async () => {
    const db = openDb("u1");
    await seedDefaults(db);
    await db.settings.put({
      key: "pay",
      value: {
        amount_cents: 200000,
        frequency: "biweekly",
        next_payday: null,
        monthly_cents: 433333,
      },
      updated_at: "2026-10-20T00:00:00Z",
    });
    installFakeApi({ session: readySession() });
    renderApp("/setup");
    const list = await screen.findByRole("list", { name: "Things to set up" });
    expect(await within(list).findAllByRole("link")).toHaveLength(7);
    await waitFor(() =>
      expect(within(list).getByRole("link", { name: /Your pay/ })).toHaveTextContent("Done"),
    );
    expect(within(list).getByRole("link", { name: /Add your money/ })).toHaveTextContent(
      "From a statement, a bank, or by hand",
    );
    expect(screen.getByRole("img", { name: "1 of 7 done" })).toBeInTheDocument();
  });

  it("Split a bill opens Split with one person, and is done once you're in a group", async () => {
    const db = openDb("u1");
    await seedDefaults(db);
    installFakeApi({ session: readySession() });
    renderApp("/setup");
    const list = await screen.findByRole("list", { name: "Things to set up" });
    const split = await within(list).findByRole("link", { name: /Split a bill/ });
    expect(split).toHaveAttribute("href", "/splits/one");
    expect(split).toHaveTextContent("Friends join free");
    expect(split).not.toHaveTextContent("Done");
    await db.settings.put({ key: "split.key.g1", value: "k", updated_at: "2026-12-02T00:00:00Z" });
    await waitFor(() => expect(split).toHaveTextContent("Done"));
  });

  it("Done for now hides Home's card for good; nothing is required", async () => {
    const user = userEvent.setup();
    await seedDefaults(openDb("u1"));
    installFakeApi({ session: readySession() });
    renderApp("/");
    expect(
      await screen.findByRole("region", { name: /Make Qash yours · 0 of 7/ }),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("link", { name: "See all, or say you're done" }));
    await user.click(await screen.findByRole("button", { name: "Done for now" }));
    await screen.findByRole("button", { name: "Customize Home" });
    await waitFor(() =>
      expect(screen.queryByRole("region", { name: /Make Qash yours/ })).toBeNull(),
    );
  });

  it("Arrange your Home opens the card editor straight away", async () => {
    await seedDefaults(openDb("u1"));
    installFakeApi({ session: readySession() });
    renderApp("/?customize=1");
    expect(await screen.findByRole("dialog", { name: "Customize Home" })).toBeInTheDocument();
  });
});

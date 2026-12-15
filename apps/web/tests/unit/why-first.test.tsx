import { screen, waitFor, within } from "@testing-library/react";
import { openDb, seedDefaults } from "../../src/data/db.ts";
import { firstThese, WHY_KEY } from "../../src/features/onboarding/why.ts";
import { installFakeApi, readySession } from "../fakeApi.ts";
import { renderApp } from "../render.tsx";

async function pick(ids: string[] | "skipped") {
  const db = openDb("u1");
  await seedDefaults(db);
  await db.settings.put({
    key: WHY_KEY,
    value: ids === "skipped" ? ids : { picked: ids },
    updated_at: "2026-12-14T00:00:00Z",
  });
  installFakeApi({ session: readySession() });
  return db;
}

describe("What brings you to Qash puts those first, and hides nothing (December 14, 2026)", () => {
  it("moves the named ids to the front, keeping the rest in order", () => {
    expect(firstThese(["a", "b", "c", "d"], ["c", "x", "a", "c"])).toEqual(["c", "a", "b", "d"]);
    expect(firstThese(["a", "b"], [])).toEqual(["a", "b"]);
  });

  it("Home: the picks' parents lead the row, said as Yours first", async () => {
    await pick(["debt", "save"]);
    renderApp("/");
    const row = await screen.findByRole("group", { name: "See more" });
    await waitFor(() =>
      expect(
        within(row)
          .getAllByRole("button")
          .map((b) => b.textContent),
        // In the table's order: Save for a goal (Goals), then Pay off debt (Your money).
      ).toEqual(["Goals", "Your money", "Recent", "Spending", "Ahead", "To do"]),
    );
    expect(screen.getByText(/Yours first:/).closest("p")).toHaveTextContent(
      "Yours first: Save for a goal, Pay off debt",
    );
  });

  it("Make Qash yours: the picks' steps come first, every step still there", async () => {
    await pick(["debt"]);
    renderApp("/setup");
    const list = await screen.findByRole("list", { name: "Things to set up" });
    await waitFor(() =>
      expect(within(list).getAllByRole("link")[0]).toHaveTextContent("Add your money"),
    );
    expect(within(list).getAllByRole("link")[1]).toHaveTextContent("Your pay");
    expect(within(list).getAllByRole("link")).toHaveLength(7);
  });

  it("Insights: the picks' cards lead until the person arranges Insights", async () => {
    const db = await pick(["save"]);
    renderApp("/insights");
    await screen.findByText(/Yours first:/);
    // Save for a goal leads with Budget & jars, before Biggest & most often (third by default).
    await waitFor(() => {
      const names = screen
        .getAllByRole("button", { name: /^Show more of/ })
        .map((b) => b.getAttribute("aria-label") ?? b.textContent ?? "");
      expect(names.findIndex((n) => /Budget & jars/.test(n))).toBeGreaterThan(-1);
      expect(names.findIndex((n) => /Budget & jars/.test(n))).toBeLessThan(
        names.findIndex((n) => /Biggest & most often/.test(n)),
      );
    });
    // Arranged by the person: their order, no "Yours first".
    await db.settings.put({
      key: "insights.layout",
      value: { order: ["money"], hidden: [] },
      updated_at: "2026-12-14T00:00:00Z",
    });
    await waitFor(() => expect(screen.queryByText(/Yours first:/)).toBeNull());
  });

  it("Me → Look & feel asks again when it was skipped", async () => {
    await pick("skipped");
    renderApp("/me/look");
    expect(
      await screen.findByRole("region", { name: "What brings you to Qash?" }),
    ).toBeInTheDocument();
  });
});

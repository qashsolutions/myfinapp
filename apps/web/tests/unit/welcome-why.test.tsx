import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import axe from "axe-core";
import { openDb, seedDefaults } from "../../src/data/db.ts";
import { OPEN_KEY } from "../../src/features/home/homeGroups.ts";
import { WHY_KEY } from "../../src/features/onboarding/WhyQashBlock.tsx";
import { installFakeApi, readySession } from "../fakeApi.ts";
import { renderApp } from "../render.tsx";

const rules = { rules: { "color-contrast": { enabled: false } } };

describe("Welcome: what Qash does, in five slides (December 14, 2026)", () => {
  it("steps through five slides with Get started always on screen", async () => {
    installFakeApi({});
    const user = userEvent.setup();
    renderApp("/welcome");
    const carousel = await screen.findByRole("region", { name: "What Qash does" });
    expect(screen.getByRole("link", { name: "Get started" })).toBeInTheDocument();
    const dots = within(carousel).getAllByRole("button", { name: /^Slide \d/ });
    expect(dots).toHaveLength(5);
    expect(dots[0]).toHaveAttribute("aria-current", "true");
    expect(within(carousel).getByRole("button", { name: "Previous" })).toBeDisabled();
    // Only the slide on screen is read out.
    expect(
      within(carousel).getByRole("heading", { name: "All your money, one place" }),
    ).toBeVisible();
    await user.click(within(carousel).getByRole("button", { name: "Next" }));
    expect(dots[1]).toHaveAttribute("aria-current", "true");
    expect(
      within(carousel).getByRole("heading", { name: "Link your bank in a minute" }),
    ).toBeInTheDocument();
    await user.click(dots[4] as HTMLElement);
    expect(within(carousel).getByRole("button", { name: "Next" })).toBeDisabled();
    expect(carousel).toHaveTextContent("No ads. We never sell your data.");
    expect((await axe.run(carousel, rules)).violations).toEqual([]);
  });
});

describe("What brings you to Qash? (December 14, 2026)", () => {
  async function open() {
    await seedDefaults(openDb("u1"));
    localStorage.removeItem(OPEN_KEY);
    installFakeApi({ session: readySession() });
    renderApp("/setup");
    return screen.findByRole("region", { name: "What brings you to Qash?" });
  }

  it("asks for at least one, then opens those parts of Home and says what was picked", async () => {
    const user = userEvent.setup();
    const block = await open();
    expect(within(block).getByRole("group", { name: "Your money" })).toBeInTheDocument();
    expect(within(block).getByRole("group", { name: "Your goals" })).toBeInTheDocument();
    await user.click(within(block).getByRole("button", { name: "Continue" }));
    expect(within(block).getByRole("alert")).toHaveTextContent("Pick at least one, or tap Skip.");
    expect(within(block).getByRole("button", { name: /See it all in one place/ })).toHaveFocus();

    await user.click(within(block).getByRole("button", { name: /Spend less/ }));
    await user.click(within(block).getByRole("button", { name: /Pay off debt/ }));
    expect(within(block).getByRole("button", { name: /Spend less/ })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect((await axe.run(block, rules)).violations).toEqual([]);
    await user.click(within(block).getByRole("button", { name: "Continue" }));
    expect(await screen.findByText(/You picked: Spend less, Pay off debt\./)).toBeInTheDocument();
    expect(JSON.parse(localStorage.getItem(OPEN_KEY) ?? "[]")).toEqual(["spending", "money"]);
    await waitFor(async () =>
      expect((await openDb("u1").settings.get(WHY_KEY))?.value).toEqual({
        picked: ["spend", "debt"],
      }),
    );
  });

  it("Skip asks nothing again", async () => {
    const user = userEvent.setup();
    const block = await open();
    await user.click(within(block).getByRole("button", { name: "Skip" }));
    await waitFor(() =>
      expect(screen.queryByRole("region", { name: "What brings you to Qash?" })).toBeNull(),
    );
    expect((await openDb("u1").settings.get(WHY_KEY))?.value).toBe("skipped");
  });
});

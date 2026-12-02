import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { installFakeApi, readySession } from "../fakeApi.ts";
import { renderApp } from "../render.tsx";

/** Send feedback (owner decision, December 1, 2026; invariant 129). */
describe("send feedback", () => {
  it("sends the person's words and the screen they came from, nothing else", async () => {
    const user = userEvent.setup();
    const api = installFakeApi({ session: readySession() });
    api.access = { state: "subscribed", plan: "connected" };
    renderApp("/money");
    await screen.findByRole("heading", { name: /Money in & out/ });
    // Then Me → Help: the screen sent is the last one outside Me.
    renderApp("/me/help");
    await user.click(await screen.findByRole("button", { name: /Send feedback/ }));
    // Never a dead button: Send with nothing typed says so.
    await user.click(screen.getByRole("button", { name: "Send" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Write a few words first.");
    await user.type(screen.getByLabelText("What's on your mind?"), "Love the Check card");
    await user.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() =>
      expect(api.calls.find((c) => c.path === "/api/feedback")?.body).toEqual({
        text: "Love the Check card",
        screen: "/money",
      }),
    );
    expect(await screen.findByRole("status")).toHaveTextContent("Thanks! It's on its way to us.");
  });
});

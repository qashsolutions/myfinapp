import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { resetEntitlements } from "../../src/features/billing/entitlements.ts";
import { FAKE_TESTER_CONSENT, installFakeApi, readySession } from "../fakeApi.ts";
import { renderApp } from "../render.tsx";

/** Tester passes (owner decision, December 1, 2026; invariant 128). */
describe("tester passes", () => {
  it("an invited tester ticks the server's agreement and starts 31 days of Connected", async () => {
    resetEntitlements();
    const user = userEvent.setup();
    const api = installFakeApi({ session: readySession() });
    api.access = { state: "choose", plan: "free" };
    api.testerPass = "waiting";
    renderApp("/budget");
    expect(await screen.findByRole("region", { name: "Tester pass" })).toHaveTextContent(
      "Connected free for 31 days.",
    );
    expect(screen.getByText("This is an early test of Qash.")).toBeInTheDocument();
    // Never a dead button: Start without the tick says what's missing.
    await user.click(screen.getByRole("button", { name: "Start my tester pass" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Tick the box to start.");
    expect(api.calls.some((c) => c.path === "/api/billing/pass/claim")).toBe(false);
    await user.click(screen.getByRole("checkbox", { name: FAKE_TESTER_CONSENT.agreement }));
    await user.click(screen.getByRole("button", { name: "Start my tester pass" }));
    await waitFor(() =>
      expect(api.calls.find((c) => c.path === "/api/billing/pass/claim")?.body).toEqual({
        consent: {
          version: FAKE_TESTER_CONSENT.version,
          lines: FAKE_TESTER_CONSENT.lines,
          agreement: FAKE_TESTER_CONSENT.agreement,
          accepted: true,
        },
      }),
    );
    expect(await screen.findByRole("heading", { name: /Make Qash yours/ })).toBeInTheDocument();
  });

  it("the plan screen names the pass and never asks for a card", async () => {
    resetEntitlements();
    const api = installFakeApi({ session: readySession() });
    const ends = new Date(Date.now() + 31 * 86_400_000).toISOString();
    api.billing = { ...api.billing, plan: "connected" };
    api.access = {
      state: "trial",
      plan: "connected",
      days: 31,
      trial_ends_at: ends,
      card_from: ends,
      pass: true,
    };
    api.testerPass = "running";
    renderApp("/me/plan");
    const current = await screen.findByRole("region", { name: "Current plan" });
    await waitFor(() => expect(current).toHaveTextContent("Tester"));
    expect(current).toHaveTextContent("Tester pass · free until");
  });

  it("the admin invites by email, sees who started, and removes a pass", async () => {
    resetEntitlements();
    const user = userEvent.setup();
    const api = installFakeApi({ session: readySession() });
    api.billing = { ...api.billing, tester: true };
    api.access = { state: "subscribed", plan: "connected" };
    renderApp("/me/plan");
    const card = await screen.findByRole("region", { name: "Tester passes" });
    await waitFor(() => expect(card).toHaveTextContent("0 of 20 used"));
    // Never a dead button: Invite with no email says so.
    await user.click(screen.getByRole("button", { name: "Invite" }));
    expect(card).toHaveTextContent("Type their email first.");
    await user.type(screen.getByLabelText("Tester's email"), "friend@example.com");
    await user.click(screen.getByRole("button", { name: "Invite" }));
    await waitFor(() => expect(card).toHaveTextContent("1 of 20 used"));
    expect(card).toHaveTextContent("friend@example.com");
    expect(card).toHaveTextContent("Invited, not started");
    await user.click(screen.getByRole("button", { name: "Remove friend@example.com" }));
    await waitFor(() => expect(card).toHaveTextContent("0 of 20 used"));
  });

  it("nobody else sees the passes", async () => {
    resetEntitlements();
    const api = installFakeApi({ session: readySession() });
    api.access = { state: "subscribed", plan: "connected" };
    renderApp("/me/plan");
    await screen.findByRole("region", { name: "Current plan" });
    expect(screen.queryByRole("region", { name: "Tester passes" })).toBeNull();
  });
});

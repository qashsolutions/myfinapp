import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { TAGLINE } from "../../src/lib/brand.ts";
import { installFakeApi, signedOut } from "../fakeApi.ts";
import { renderApp } from "../render.tsx";

/** What Qash is, under the logo on Welcome (owner, December 2, 2026). */
describe("tagline", () => {
  it("Welcome says what Qash is under the logo", async () => {
    installFakeApi({ session: signedOut() });
    renderApp("/welcome");
    expect(await screen.findByText(TAGLINE)).toBeInTheDocument();
  });
  it("is the same words as the website and the emails", async () => {
    const { TAGLINE: site } = await import("../../../site/src/data/site.ts");
    expect(site).toBe(TAGLINE);
    expect(TAGLINE).toBe(
      "Personal budgeting and fiscal prudence for everyone. Privacy first, zero AI, no ads ever.",
    );
  });
});

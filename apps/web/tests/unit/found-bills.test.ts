import { rollForward } from "../../src/features/forecast/useRecurring.ts";

/**
 * Found on November 30, 2026 linking a real bank: an every-3-months charge read "next ~Oct 10".
 * A found run's next date is always today or later, keeping its day.
 */
describe("rollForward", () => {
  it("leaves a date still ahead alone", async () => {
    expect(
      await rollForward({ interval: "monthly", next_date: "2026-12-04", days: null }, "2026-11-30"),
    ).toBe("2026-12-04");
  });

  it("steps an every-3-months run past today, on its own day", async () => {
    expect(
      await rollForward(
        { interval: "quarterly", next_date: "2026-10-10", days: null },
        "2026-11-30",
      ),
    ).toBe("2027-01-10");
  });

  it("a monthly run on the 31st keeps the month's last day", async () => {
    expect(
      await rollForward({ interval: "monthly", next_date: "2026-08-31", days: null }, "2026-11-30"),
    ).toBe("2026-11-30");
  });

  it("every 2 weeks steps 14 days at a time", async () => {
    expect(
      await rollForward(
        { interval: "biweekly", next_date: "2026-11-06", days: null },
        "2026-11-30",
      ),
    ).toBe("2026-12-04");
  });

  it("twice a month takes the next of its two days", async () => {
    expect(
      await rollForward(
        { interval: "semimonthly", next_date: "2026-11-15", days: [15, 31] },
        "2026-11-30",
      ),
    ).toBe("2026-11-30");
    expect(
      await rollForward(
        { interval: "semimonthly", next_date: "2026-11-15", days: [1, 15] },
        "2026-11-30",
      ),
    ).toBe("2026-12-01");
  });
});

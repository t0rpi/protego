import { describe, expect, it } from "vitest";
import { bookedTimeStatus, EXTENSION_PROMPT_MINUTES, overrunStatus } from "./booked-time";

const start = new Date("2026-12-05T10:00:00Z");
const at = (minutes: number) => new Date(start.getTime() + minutes * 60_000);

describe("bookedTimeStatus", () => {
  it("is running while more than five minutes are left", () => {
    const status = bookedTimeStatus({ startedAt: start, bookedHours: 0.5, now: at(10) });
    expect(status.phase).toBe("running");
    expect(status.minutesLeft).toBe(20);
    expect(status.endsAt.toISOString()).toBe("2026-12-05T10:30:00.000Z");
  });

  it("asks the client five minutes before the end", () => {
    expect(EXTENSION_PROMPT_MINUTES).toBe(5);
    expect(bookedTimeStatus({ startedAt: start, bookedHours: 0.5, now: at(24.9) }).phase).toBe("running");
    const status = bookedTimeStatus({ startedAt: start, bookedHours: 0.5, now: at(25) });
    expect(status.phase).toBe("ending");
    expect(status.minutesLeft).toBe(5);
  });

  it("rounds the minutes left up, so the last seconds still read as one minute", () => {
    const status = bookedTimeStatus({ startedAt: start, bookedHours: 0.5, now: at(29.5) });
    expect(status.phase).toBe("ending");
    expect(status.minutesLeft).toBe(1);
  });

  it("is over from the booked end on", () => {
    const atEnd = bookedTimeStatus({ startedAt: start, bookedHours: 0.5, now: at(30) });
    expect(atEnd.phase).toBe("over");
    expect(atEnd.minutesLeft).toBe(0);
    expect(atEnd.minutesOver).toBe(0);

    const later = bookedTimeStatus({ startedAt: start, bookedHours: 0.5, now: at(42.7) });
    expect(later.phase).toBe("over");
    expect(later.minutesOver).toBe(12);
  });

  it("moves the end by the extensions the client has paid for", () => {
    const status = bookedTimeStatus({ startedAt: start, bookedHours: 0.5, paidExtensionHours: 0.5, now: at(42) });
    expect(status.phase).toBe("running");
    expect(status.minutesLeft).toBe(18);
    expect(status.endsAt.toISOString()).toBe("2026-12-05T11:00:00.000Z");
  });

  it("works for hours booked by the hour", () => {
    const status = bookedTimeStatus({ startedAt: start, bookedHours: 2, paidExtensionHours: 1, now: at(176) });
    expect(status.phase).toBe("ending");
    expect(status.minutesLeft).toBe(4);
  });

  it("takes the warning time from the caller when given", () => {
    expect(bookedTimeStatus({ startedAt: start, bookedHours: 1, now: at(48), warnMinutes: 15 }).phase).toBe("ending");
    expect(bookedTimeStatus({ startedAt: start, bookedHours: 1, now: at(44), warnMinutes: 15 }).phase).toBe("running");
  });

  it("ignores negative hours instead of ending before the start", () => {
    const status = bookedTimeStatus({ startedAt: start, bookedHours: -1, paidExtensionHours: -2, now: at(1) });
    expect(status.endsAt.getTime()).toBe(start.getTime());
    expect(status.phase).toBe("over");
  });
});

describe("overrunStatus", () => {
  it("is inside the reserve while part of it is unused", () => {
    expect(overrunStatus(0, 0.5)).toEqual({ stage: "in_reserve", reserveMinutesLeft: 30 });
    expect(overrunStatus(29, 0.5)).toEqual({ stage: "in_reserve", reserveMinutesLeft: 1 });
  });

  it("is past the reserve from the minute it is spent", () => {
    expect(overrunStatus(30, 0.5)).toEqual({ stage: "past_reserve", reserveMinutesLeft: 0 });
    // The founder's test mission: 34 minutes past a 30-minute reserve.
    expect(overrunStatus(34, 0.5)).toEqual({ stage: "past_reserve", reserveMinutesLeft: 0 });
  });

  it("works for a reserve of one hour", () => {
    expect(overrunStatus(45, 1)).toEqual({ stage: "in_reserve", reserveMinutesLeft: 15 });
    expect(overrunStatus(60, 1)).toEqual({ stage: "past_reserve", reserveMinutesLeft: 0 });
  });

  it("has nothing in reserve when the city holds none", () => {
    expect(overrunStatus(0, 0)).toEqual({ stage: "past_reserve", reserveMinutesLeft: 0 });
    expect(overrunStatus(3, -1)).toEqual({ stage: "past_reserve", reserveMinutesLeft: 0 });
  });
});

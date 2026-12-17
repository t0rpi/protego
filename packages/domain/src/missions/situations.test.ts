import { describe, expect, it } from "vitest";
import { asksContextKind, BOOKING_SITUATIONS, bookingSituationPath, parseBookingPreset } from "./situations";

const ESCORT_DURATIONS = [0.5, 1, 1.5, 2];

describe("booking situations", () => {
  it("opens only MVP services", () => {
    for (const situation of BOOKING_SITUATIONS) {
      expect(["protect_ride", "escort"]).toContain(situation.service);
    }
  });

  it("builds the booking address with the preset in the query", () => {
    const [atm, stranger, club] = BOOKING_SITUATIONS;
    expect(bookingSituationPath(atm!)).toBe("/booking/escort?context=atm&duration=0.5");
    expect(bookingSituationPath(stranger!)).toBe("/booking/escort?context=stranger&duration=1");
    expect(bookingSituationPath(club!)).toBe("/booking/protect_ride?context=club");
  });

  it("every preset duration is one the Escort screen offers", () => {
    for (const situation of BOOKING_SITUATIONS) {
      if (situation.service === "escort") {
        expect(ESCORT_DURATIONS).toContain(situation.durationHours);
      }
    }
  });
});

describe("parseBookingPreset", () => {
  it("reads a known context and an offered duration", () => {
    expect(parseBookingPreset({ context: "atm", duration: "0.5" }, ESCORT_DURATIONS)).toEqual({
      contextKind: "atm",
      durationHours: 0.5,
    });
  });

  it("with no parameters changes nothing", () => {
    expect(parseBookingPreset({}, ESCORT_DURATIONS)).toEqual({ contextKind: null, durationHours: null });
  });

  it("ignores a context outside the list", () => {
    expect(parseBookingPreset({ context: "vip" }, ESCORT_DURATIONS).contextKind).toBeNull();
  });

  it("ignores a duration the service does not offer", () => {
    expect(parseBookingPreset({ duration: "8" }, ESCORT_DURATIONS).durationHours).toBeNull();
    expect(parseBookingPreset({ duration: "0.25" }, ESCORT_DURATIONS).durationHours).toBeNull();
    expect(parseBookingPreset({ duration: "abc" }, ESCORT_DURATIONS).durationHours).toBeNull();
    expect(parseBookingPreset({ duration: "1" }, []).durationHours).toBeNull();
  });

  it("takes the first value when a parameter is repeated", () => {
    expect(parseBookingPreset({ context: ["club", "atm"], duration: ["1", "2"] }, ESCORT_DURATIONS)).toEqual({
      contextKind: "club",
      durationHours: 1,
    });
  });
});

describe("asksContextKind", () => {
  it("does not ask again what a situation already said", () => {
    for (const situation of BOOKING_SITUATIONS) {
      const preset = parseBookingPreset({ context: situation.contextKind }, ESCORT_DURATIONS);
      expect(asksContextKind(preset)).toBe(false);
    }
  });

  it("asks when the booking was opened from the list of services", () => {
    expect(asksContextKind(parseBookingPreset({}, ESCORT_DURATIONS))).toBe(true);
  });

  it("asks when the address carried a context it does not know", () => {
    expect(asksContextKind(parseBookingPreset({ context: "something_else" }, ESCORT_DURATIONS))).toBe(true);
  });
});

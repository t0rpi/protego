import { describe, expect, it } from "vitest";
import {
  asksContextKind,
  awaitsPersonChoice,
  BOOKING_SITUATIONS,
  BOOKING_SITUATIONS_FOR_OTHER,
  bookingServicePath,
  bookingSituationPath,
  isChildRelation,
  parseBookingPreset,
  type BookingSituation,
  type BookingSituationKey,
} from "./situations";

const ESCORT_DURATIONS = [1, 1.5];

function situation(key: BookingSituationKey): BookingSituation {
  const found = BOOKING_SITUATIONS.find((item) => item.key === key);
  if (!found) throw new Error(`no situation ${key}`);
  return found;
}

describe("booking situations", () => {
  it("opens only MVP services", () => {
    for (const item of BOOKING_SITUATIONS) {
      expect(["protect_ride", "escort", "hourly"]).toContain(item.service);
    }
  });

  it("gives every service at least one situation: four, one and one", () => {
    // Since the price steps (2026-12-22) "I take out money" is a ride
    // with the agent coming in, not half an hour of Escort.
    const count = (service: string) => BOOKING_SITUATIONS.filter((item) => item.service === service).length;
    expect(count("protect_ride")).toBe(4);
    expect(count("escort")).toBe(1);
    expect(count("hourly")).toBe(1);
  });

  it("has six, each with its own key", () => {
    expect(BOOKING_SITUATIONS).toHaveLength(6);
    expect(new Set(BOOKING_SITUATIONS.map((item) => item.key)).size).toBe(6);
  });

  it("builds the booking address with the preset in the query", () => {
    expect(bookingSituationPath(situation("atm"))).toBe("/booking/protect_ride?context=atm&inside=1");
    expect(bookingSituationPath(situation("stranger"))).toBe("/booking/escort?context=stranger&duration=1");
    expect(bookingSituationPath(situation("club"))).toBe("/booking/protect_ride?context=club");
    expect(bookingSituationPath(situation("late"))).toBe("/booking/protect_ride?context=usual");
    expect(bookingSituationPath(situation("station"))).toBe("/booking/protect_ride?context=usual");
    expect(bookingSituationPath(situation("event"))).toBe("/booking/hourly?context=usual");
  });

  it("any situation can be opened for someone else", () => {
    expect(bookingSituationPath(situation("atm"), { forOther: true })).toBe(
      "/booking/protect_ride?context=atm&for=other&inside=1"
    );
    expect(bookingSituationPath(situation("event"), { forOther: true })).toBe(
      "/booking/hourly?context=usual&for=other"
    );
    expect(bookingSituationPath(situation("club"), { forOther: false })).toBe("/booking/protect_ride?context=club");
  });

  it("a service's own card opens its booking, for the client or for someone else", () => {
    expect(bookingServicePath("protect_ride")).toBe("/booking/protect_ride");
    expect(bookingServicePath("hourly", { forOther: false })).toBe("/booking/hourly");
    expect(bookingServicePath("escort", { forOther: true })).toBe("/booking/escort?for=other");
  });

  it("uses only contexts the database knows", () => {
    for (const item of BOOKING_SITUATIONS) {
      expect(["usual", "stranger", "atm", "club"]).toContain(item.contextKind);
    }
  });

  it("every address reads back as the same preset", () => {
    for (const forOther of [false, true]) {
      for (const item of BOOKING_SITUATIONS) {
        const query = bookingSituationPath(item, { forOther }).split("?")[1] ?? "";
        const params = Object.fromEntries(query.split("&").filter(Boolean).map((pair) => pair.split("="))) as Record<
          string,
          string
        >;
        expect(parseBookingPreset(params, item.service === "escort" ? ESCORT_DURATIONS : [])).toEqual({
          contextKind: item.contextKind,
          durationHours: item.durationHours,
          forOther,
          ownVehicle: false,
          accompanyInside: Boolean(item.accompanyInside),
        });
      }
    }
  });

  it("every preset duration is one the Escort screen offers", () => {
    for (const item of BOOKING_SITUATIONS) {
      if (item.service === "escort") {
        expect(ESCORT_DURATIONS).toContain(item.durationHours);
      }
    }
  });
});

describe("booking situations for someone dear", () => {
  it("keep the same split between the services: three, two and one", () => {
    const count = (service: string) => BOOKING_SITUATIONS_FOR_OTHER.filter((item) => item.service === service).length;
    expect(BOOKING_SITUATIONS_FOR_OTHER).toHaveLength(6);
    expect(new Set(BOOKING_SITUATIONS_FOR_OTHER.map((item) => item.key)).size).toBe(6);
    expect(count("protect_ride")).toBe(3);
    expect(count("escort")).toBe(2);
    expect(count("hourly")).toBe(1);
  });

  it("open the booking for someone else, with a duration the service offers and a context the database knows", () => {
    for (const item of BOOKING_SITUATIONS_FOR_OTHER) {
      expect(bookingSituationPath(item, { forOther: true })).toMatch(/[?&]for=other(&|$)/);
      expect(["usual", "stranger", "atm", "club"]).toContain(item.contextKind);
      if (item.service === "escort") expect(ESCORT_DURATIONS).toContain(item.durationHours);
    }
  });

  it("the child's way to school opens Protect Ride for someone else", () => {
    const school = BOOKING_SITUATIONS_FOR_OTHER.find((item) => item.key === "school");
    expect(bookingSituationPath(school!, { forOther: true })).toBe("/booking/protect_ride?context=usual&for=other");
  });

  it("the child's way to school is offered only for someone else, never as the client's own situation", () => {
    expect(BOOKING_SITUATIONS.some((item) => item.key === "school")).toBe(false);
  });

  it("the small child's way to kindergarten opens Escort with the family's own car", () => {
    const kindergarten = BOOKING_SITUATIONS_FOR_OTHER.find((item) => item.key === "kindergarten");
    const path = bookingSituationPath(kindergarten!, { forOther: true });
    expect(path).toBe("/booking/escort?context=usual&duration=1&for=other&vehicle=own");
    expect(parseBookingPreset({ context: "usual", duration: "1", for: "other", vehicle: "own" }, ESCORT_DURATIONS)).toEqual({
      contextKind: "usual",
      durationHours: 1,
      forOther: true,
      ownVehicle: true,
      accompanyInside: false,
    });
  });

  it("no card of the client's own opens with a vehicle picked in advance", () => {
    expect(BOOKING_SITUATIONS.some((item) => item.ownVehicle)).toBe(false);
  });

  it("reads 'with my own car' only from the exact word", () => {
    expect(parseBookingPreset({ vehicle: "own" }, []).ownVehicle).toBe(true);
    expect(parseBookingPreset({ vehicle: ["own", "protego"] }, []).ownVehicle).toBe(true);
    expect(parseBookingPreset({ vehicle: "protego" }, []).ownVehicle).toBe(false);
    expect(parseBookingPreset({}, []).ownVehicle).toBe(false);
  });

  it("the errand is an hour of Escort, with nothing assumed about the trip", () => {
    const errand = BOOKING_SITUATIONS_FOR_OTHER.find((item) => item.key === "errand");
    expect(bookingSituationPath(errand!, { forOther: true })).toBe(
      "/booking/escort?context=usual&duration=1&for=other"
    );
  });
});

describe("isChildRelation", () => {
  it("is true only for a person saved as a child", () => {
    expect(isChildRelation("child")).toBe(true);
    for (const other of ["parent", "partner", "other", "self", "", null, undefined]) {
      expect(isChildRelation(other)).toBe(false);
    }
  });
});

describe("parseBookingPreset", () => {
  it("reads a known context and an offered duration", () => {
    expect(parseBookingPreset({ context: "stranger", duration: "1" }, ESCORT_DURATIONS)).toEqual({
      contextKind: "stranger",
      durationHours: 1,
      forOther: false,
      ownVehicle: false,
      accompanyInside: false,
    });
  });

  it("reads 'the agent comes in' only from the exact value, and half an hour is no longer offered", () => {
    expect(parseBookingPreset({ context: "atm", inside: "1" }, []).accompanyInside).toBe(true);
    expect(parseBookingPreset({ inside: "yes" }, []).accompanyInside).toBe(false);
    expect(parseBookingPreset({ duration: "0.5" }, ESCORT_DURATIONS).durationHours).toBeNull();
    expect(parseBookingPreset({ duration: "2" }, ESCORT_DURATIONS).durationHours).toBeNull();
  });

  it("with no parameters changes nothing", () => {
    expect(parseBookingPreset({}, ESCORT_DURATIONS)).toEqual({
      contextKind: null,
      durationHours: null,
      forOther: false,
      ownVehicle: false,
      accompanyInside: false,
    });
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
      forOther: false,
      ownVehicle: false,
      accompanyInside: false,
    });
  });

  it("reads 'for someone else' only from the exact word", () => {
    expect(parseBookingPreset({ for: "other" }, []).forOther).toBe(true);
    expect(parseBookingPreset({ for: ["other", "me"] }, []).forOther).toBe(true);
    expect(parseBookingPreset({ for: "me" }, []).forOther).toBe(false);
    expect(parseBookingPreset({ for: "true" }, []).forOther).toBe(false);
    expect(parseBookingPreset({ for: "" }, []).forOther).toBe(false);
  });
});

describe("awaitsPersonChoice", () => {
  const forOther = parseBookingPreset({ for: "other" }, []);
  const plain = parseBookingPreset({}, []);

  it("a booking for someone else does not assume it is for the client", () => {
    expect(awaitsPersonChoice(forOther.forOther, false)).toBe(true);
  });

  it("stops waiting once the client has picked", () => {
    expect(awaitsPersonChoice(forOther.forOther, true)).toBe(false);
  });

  it("any other booking stays 'for me' unless changed", () => {
    expect(awaitsPersonChoice(plain.forOther, false)).toBe(false);
    expect(awaitsPersonChoice(plain.forOther, true)).toBe(false);
  });
});

describe("asksContextKind", () => {
  it("does not ask again what a situation already said", () => {
    for (const item of BOOKING_SITUATIONS) {
      const preset = parseBookingPreset({ context: item.contextKind }, ESCORT_DURATIONS);
      expect(asksContextKind(preset)).toBe(false);
    }
  });

  it("asks when a service was opened for someone else, with nothing said about the context", () => {
    expect(asksContextKind(parseBookingPreset({ for: "other" }, []))).toBe(true);
  });

  it("asks when the booking was opened from the list of services", () => {
    expect(asksContextKind(parseBookingPreset({}, ESCORT_DURATIONS))).toBe(true);
  });

  it("asks when the address carried a context it does not know", () => {
    expect(asksContextKind(parseBookingPreset({ context: "something_else" }, ESCORT_DURATIONS))).toBe(true);
  });
});

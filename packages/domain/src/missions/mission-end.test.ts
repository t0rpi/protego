import { describe, expect, it } from "vitest";
import {
  acceptsFeedback,
  chargedTotal,
  feedbackLeft,
  feedbackText,
  isRating,
  isUnfinishedBooking,
  rebookHref,
  rebookedAddress,
  type PaymentRow,
} from "./mission-end";

function row(partial: Partial<PaymentRow>): PaymentRow {
  return { stripe_payment_intent_id: "pi_1", type: "auth", status: "requires_capture", amount: 99, ...partial };
}

describe("chargedTotal", () => {
  it("is null while only a hold exists", () => {
    expect(chargedTotal([row({})])).toBeNull();
  });

  it("is null with no payments at all", () => {
    expect(chargedTotal([])).toBeNull();
  });

  it("is the captured amount, not the amount held", () => {
    expect(
      chargedTotal([
        row({ type: "auth", status: "requires_capture", amount: 118.8 }),
        row({ type: "capture", status: "succeeded", amount: 99 }),
      ])
    ).toBe(99);
  });

  it("adds an extension paid on its own payment", () => {
    expect(
      chargedTotal([
        row({ type: "capture", status: "succeeded", amount: 338.8 }),
        row({ stripe_payment_intent_id: "pi_2", type: "overage_auth", status: "succeeded", amount: 169.4 }),
        row({ stripe_payment_intent_id: "pi_3", type: "segment_auth", status: "succeeded", amount: 15 }),
      ])
    ).toBe(523.2);
  });

  it("counts a payment written down twice only once", () => {
    expect(
      chargedTotal([
        row({ type: "capture", status: "succeeded", amount: 99 }),
        row({ type: "capture", status: "succeeded", amount: 99 }),
      ])
    ).toBe(99);
  });

  it("ignores released, refused and refunded rows", () => {
    expect(
      chargedTotal([
        row({ type: "auth", status: "canceled", amount: 99 }),
        row({ type: "refund", status: "succeeded", amount: 99 }),
        row({ stripe_payment_intent_id: "pi_2", type: "capture", status: "failed", amount: 99 }),
      ])
    ).toBeNull();
  });

  it("takes the late-cancellation fee as what was charged", () => {
    expect(
      chargedTotal([
        row({ type: "auth", status: "requires_capture", amount: 99 }),
        row({ type: "capture", status: "succeeded", amount: 30 }),
      ])
    ).toBe(30);
  });

  it("does not drift on sums of bani", () => {
    expect(
      chargedTotal([
        row({ type: "capture", status: "succeeded", amount: 0.1 }),
        row({ stripe_payment_intent_id: "pi_2", type: "overage_auth", status: "succeeded", amount: 0.2 }),
      ])
    ).toBe(0.3);
  });
});

describe("isUnfinishedBooking", () => {
  it("is true before the card step only", () => {
    expect(isUnfinishedBooking("draft")).toBe(true);
    expect(isUnfinishedBooking("quoted")).toBe(true);
    for (const status of ["review", "confirmed", "assigned", "enroute", "arrived", "active", "done", "cancelled_client"]) {
      expect(isUnfinishedBooking(status)).toBe(false);
    }
  });
});

describe("rebookHref", () => {
  it("opens the booking of the same service with the earlier mission", () => {
    expect(rebookHref({ id: "abc-123", service_key: "protect_ride" })).toBe("/booking/protect_ride?again=abc-123");
    expect(rebookHref({ id: "abc-123", service_key: "escort" })).toBe("/booking/escort?again=abc-123");
    expect(rebookHref({ id: "abc-123", service_key: "hourly" })).toBe("/booking/hourly?again=abc-123");
  });

  it("is null for a service the app does not book, or without a mission", () => {
    expect(rebookHref({ id: "abc-123", service_key: "cargo" })).toBeNull();
    expect(rebookHref({ id: "abc-123", service_key: null })).toBeNull();
    expect(rebookHref({ id: "", service_key: "escort" })).toBeNull();
  });
});

describe("rebookedAddress", () => {
  const door = {
    formatted_address: "Strada Alexandru Cazaban 59, Oradea 410282, România",
    place_id: "place-door",
    lat: 47.07,
    lng: 21.94,
    types: ["street_address"],
    has_street_number: true,
  };
  const street = {
    formatted_address: "Strada Alexandru Cazaban, Oradea, România",
    place_id: "place-street",
    lat: 47.071,
    lng: 21.941,
    types: ["route"],
    has_street_number: false,
  };
  const town = {
    formatted_address: "Oradea, România",
    place_id: "place-town",
    lat: 47.05,
    lng: 21.92,
    types: ["locality", "political"],
  };

  it("takes an address found down to the door as the map writes it", () => {
    expect(rebookedAddress("Strada Alexandru Cazaban 59, Oradea", door)).toEqual({
      address: "Strada Alexandru Cazaban 59, Oradea 410282, România",
      placeId: "place-door",
      precision: "exact",
      numberStatus: null,
      point: { lat: 47.07, lng: 21.94 },
    });
  });

  it("keeps the earlier text when only the street is found and the text carries a number", () => {
    expect(rebookedAddress("Strada Alexandru Cazaban 59A, Oradea, România", street)).toEqual({
      address: "Strada Alexandru Cazaban 59A, Oradea, România",
      placeId: "place-street",
      precision: "street",
      numberStatus: "notFound",
      point: { lat: 47.071, lng: 21.941 },
    });
  });

  it("leaves the number to be asked for when the earlier text has none", () => {
    const again = rebookedAddress("Strada Alexandru Cazaban, Oradea 410282, România", street);
    expect(again?.precision).toBe("street");
    expect(again?.numberStatus).toBeNull();
    expect(again?.address).toBe("Strada Alexandru Cazaban, Oradea, România");
  });

  it("is null for a town, for nothing found and for an empty text", () => {
    expect(rebookedAddress("Oradea", town)).toBeNull();
    expect(rebookedAddress("Strada care nu există 1", null)).toBeNull();
    expect(rebookedAddress("   ", door)).toBeNull();
  });

  it("accepts a named place", () => {
    const station = {
      formatted_address: "Gara Oradea, Piața București, Oradea, România",
      place_id: "place-station",
      lat: 47.06,
      lng: 21.93,
      types: ["train_station", "point_of_interest", "establishment"],
    };
    expect(rebookedAddress("Gara Oradea", station)?.precision).toBe("exact");
  });
});

describe("isRating", () => {
  it("is a whole number from one to five", () => {
    for (const stars of [1, 2, 3, 4, 5]) expect(isRating(stars)).toBe(true);
    for (const stars of [0, 6, -1, 2.5, Number.NaN]) expect(isRating(stars)).toBe(false);
  });
});

describe("feedbackText", () => {
  it("is the text without the spaces around it", () => {
    expect(feedbackText("  Agentul a întârziat.  ")).toBe("Agentul a întârziat.");
  });

  it("is null for nothing, and for more than the server takes", () => {
    expect(feedbackText("")).toBeNull();
    expect(feedbackText("   \n ")).toBeNull();
    expect(feedbackText("a".repeat(1001))).toBeNull();
    expect(feedbackText("a".repeat(1000))).toHaveLength(1000);
  });
});

describe("feedbackLeft", () => {
  it("counts down from three and never below zero", () => {
    expect(feedbackLeft(0)).toBe(3);
    expect(feedbackLeft(2)).toBe(1);
    expect(feedbackLeft(3)).toBe(0);
    expect(feedbackLeft(7)).toBe(0);
  });
});

describe("acceptsFeedback", () => {
  it("is for a mission that is over, however it ended", () => {
    for (const status of ["done", "cancelled_client", "cancelled_agent", "cancelled_dispatcher", "no_agent_available"]) {
      expect(acceptsFeedback(status)).toBe(true);
    }
    for (const status of ["draft", "quoted", "review", "confirmed", "assigned", "enroute", "arrived", "active"]) {
      expect(acceptsFeedback(status)).toBe(false);
    }
  });
});

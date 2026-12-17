import { describe, expect, it } from "vitest";
import { bookingStepPosition, bookingSteps, nextBookingStep, previousBookingStep } from "./booking-steps";

describe("bookingSteps", () => {
  it("gives Protect Ride no step for how the client travels", () => {
    expect(bookingSteps("protect_ride")).toEqual(["where", "context", "quote", "payment", "result"]);
  });

  it("keeps that step for the services where it changes the price", () => {
    expect(bookingSteps("escort")).toEqual(["where", "mobility", "context", "quote", "payment", "result"]);
    expect(bookingSteps("hourly")).toEqual(bookingSteps("escort"));
  });
});

describe("nextBookingStep", () => {
  it("goes from the addresses straight to the last details for a ride", () => {
    expect(nextBookingStep("protect_ride", "where")).toBe("context");
    expect(nextBookingStep("escort", "where")).toBe("mobility");
    expect(nextBookingStep("hourly", "mobility")).toBe("context");
  });

  it("ends at the result, and knows no step a ride does not have", () => {
    expect(nextBookingStep("escort", "result")).toBeNull();
    expect(nextBookingStep("protect_ride", "mobility")).toBeNull();
  });
});

describe("previousBookingStep", () => {
  it("retraces the steps before the offer", () => {
    expect(previousBookingStep("protect_ride", "context")).toBe("where");
    expect(previousBookingStep("escort", "context")).toBe("mobility");
    expect(previousBookingStep("escort", "mobility")).toBe("where");
  });

  it("leaves the booking from the first step", () => {
    expect(previousBookingStep("protect_ride", "where")).toBeNull();
    expect(previousBookingStep("hourly", "where")).toBeNull();
  });

  it("has no way back from the offer, which the server has already priced", () => {
    expect(previousBookingStep("protect_ride", "quote")).toBeNull();
    expect(previousBookingStep("escort", "quote")).toBeNull();
  });

  it("goes back from the card to the offer, and nowhere from the result", () => {
    expect(previousBookingStep("protect_ride", "payment")).toBe("quote");
    expect(previousBookingStep("hourly", "payment")).toBe("quote");
    expect(previousBookingStep("hourly", "result")).toBeNull();
  });
});

describe("bookingStepPosition", () => {
  it("counts choosing the service as step 1", () => {
    expect(bookingStepPosition("protect_ride", "where")).toEqual({ current: 2, total: 6 });
    expect(bookingStepPosition("protect_ride", "context")).toEqual({ current: 3, total: 6 });
    expect(bookingStepPosition("protect_ride", "result")).toEqual({ current: 6, total: 6 });
  });

  it("has one more step where the client says how they travel", () => {
    expect(bookingStepPosition("escort", "where")).toEqual({ current: 2, total: 7 });
    expect(bookingStepPosition("escort", "mobility")).toEqual({ current: 3, total: 7 });
    expect(bookingStepPosition("hourly", "result")).toEqual({ current: 7, total: 7 });
  });
});

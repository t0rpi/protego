import { describe, expect, it } from "vitest";
import { bookingStepPosition, bookingSteps, nextBookingStep, previousBookingStep } from "./booking-steps";

describe("bookingSteps", () => {
  it("makes a ride three screens and the card: where, how, confirm", () => {
    expect(bookingSteps("protect_ride")).toEqual(["where", "options", "review", "payment", "result"]);
  });

  it("keeps the step for how the client travels where it changes the price", () => {
    expect(bookingSteps("escort")).toEqual(["where", "mobility", "review", "payment", "result"]);
    expect(bookingSteps("hourly")).toEqual(bookingSteps("escort"));
  });
});

describe("nextBookingStep", () => {
  it("goes from the addresses to the options for a ride, and from there to the review", () => {
    expect(nextBookingStep("protect_ride", "where")).toBe("options");
    expect(nextBookingStep("protect_ride", "options")).toBe("review");
    expect(nextBookingStep("escort", "options")).toBeNull();
    expect(nextBookingStep("escort", "where")).toBe("mobility");
    expect(nextBookingStep("hourly", "mobility")).toBe("review");
  });

  it("goes from the review to the card, with no offer screen in between", () => {
    expect(nextBookingStep("protect_ride", "review")).toBe("payment");
    expect(nextBookingStep("escort", "review")).toBe("payment");
  });

  it("ends at the result, and knows no step a ride does not have", () => {
    expect(nextBookingStep("escort", "result")).toBeNull();
    expect(nextBookingStep("protect_ride", "mobility")).toBeNull();
  });
});

describe("previousBookingStep", () => {
  it("retraces the steps before the card", () => {
    expect(previousBookingStep("protect_ride", "review")).toBe("options");
    expect(previousBookingStep("protect_ride", "options")).toBe("where");
    expect(previousBookingStep("escort", "review")).toBe("mobility");
    expect(previousBookingStep("escort", "mobility")).toBe("where");
  });

  it("leaves the booking from the first step", () => {
    expect(previousBookingStep("protect_ride", "where")).toBeNull();
    expect(previousBookingStep("hourly", "where")).toBeNull();
  });

  it("has no way back from the card, once the server has priced the mission", () => {
    expect(previousBookingStep("protect_ride", "payment")).toBeNull();
    expect(previousBookingStep("escort", "payment")).toBeNull();
    expect(previousBookingStep("hourly", "result")).toBeNull();
  });
});

describe("bookingStepPosition", () => {
  it("counts choosing the service as step 1", () => {
    expect(bookingStepPosition("protect_ride", "where")).toEqual({ current: 2, total: 6 });
    expect(bookingStepPosition("protect_ride", "options")).toEqual({ current: 3, total: 6 });
    expect(bookingStepPosition("protect_ride", "review")).toEqual({ current: 4, total: 6 });
    expect(bookingStepPosition("protect_ride", "result")).toEqual({ current: 6, total: 6 });
  });

  it("has one more step where the client says how they travel", () => {
    expect(bookingStepPosition("escort", "where")).toEqual({ current: 2, total: 6 });
    expect(bookingStepPosition("escort", "mobility")).toEqual({ current: 3, total: 6 });
    expect(bookingStepPosition("hourly", "result")).toEqual({ current: 6, total: 6 });
  });
});

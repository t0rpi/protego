import { describe, expect, it } from "vitest";
import { AUTO_PICKUP_MAX_ACCURACY_METERS, isPositionGoodForPickup } from "./own-location";

describe("isPositionGoodForPickup", () => {
  it("takes a position good to a doorway or two", () => {
    expect(isPositionGoodForPickup(5)).toBe(true);
    expect(isPositionGoodForPickup(0)).toBe(true);
    expect(isPositionGoodForPickup(AUTO_PICKUP_MAX_ACCURACY_METERS)).toBe(true);
  });

  it("does not send an agent to a position good to a few hundred metres", () => {
    expect(isPositionGoodForPickup(AUTO_PICKUP_MAX_ACCURACY_METERS + 1)).toBe(false);
    expect(isPositionGoodForPickup(400)).toBe(false);
    expect(isPositionGoodForPickup(3500)).toBe(false);
  });

  it("does not trust a position that does not say how accurate it is", () => {
    expect(isPositionGoodForPickup(null)).toBe(false);
    expect(isPositionGoodForPickup(undefined)).toBe(false);
    expect(isPositionGoodForPickup(Number.NaN)).toBe(false);
    expect(isPositionGoodForPickup(-1)).toBe(false);
    expect(isPositionGoodForPickup(Number.POSITIVE_INFINITY)).toBe(false);
  });
});

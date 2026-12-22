import { describe, expect, it } from "vitest";
import { pickupRowState, type PickupRowInput } from "./pickup-row";

const base: PickupRowInput = {
  isRide: true,
  editing: false,
  pickupReady: false,
  pickupFromOwnPosition: false,
  firstLookPending: true,
};

describe("pickupRowState", () => {
  it("says the phone's own position on one row", () => {
    expect(pickupRowState({ ...base, pickupReady: true, pickupFromOwnPosition: true, firstLookPending: false })).toBe(
      "own-position"
    );
  });

  it("says it is looking while the first look lasts", () => {
    expect(pickupRowState(base)).toBe("looking");
  });

  it("gives the field once the first look ended with no pickup", () => {
    expect(pickupRowState({ ...base, firstLookPending: false })).toBe("field");
  });

  it("keeps the field for a place the client gave by hand", () => {
    expect(pickupRowState({ ...base, pickupReady: true, pickupFromOwnPosition: false })).toBe("field");
    expect(pickupRowState({ ...base, pickupReady: true, pickupFromOwnPosition: false, firstLookPending: false })).toBe(
      "field"
    );
  });

  it("keeps the field open while the client is changing the pickup", () => {
    expect(pickupRowState({ ...base, editing: true })).toBe("field");
    expect(pickupRowState({ ...base, editing: true, pickupReady: true, pickupFromOwnPosition: true })).toBe("field");
  });

  it("has no row outside a ride", () => {
    expect(pickupRowState({ ...base, isRide: false })).toBe("field");
    expect(pickupRowState({ ...base, isRide: false, pickupReady: true, pickupFromOwnPosition: true })).toBe("field");
  });

  it("a position that comes late still becomes the row", () => {
    // The field was showing (the look had ended); the position arrives.
    expect(pickupRowState({ ...base, firstLookPending: false, pickupReady: true, pickupFromOwnPosition: true })).toBe(
      "own-position"
    );
  });
});

import { describe, expect, it } from "vitest";
import { blockDurationChoices } from "./duration-choices";

describe("blockDurationChoices", () => {
  it("the pilot's Escort: an hour and an hour and a half", () => {
    expect(blockDurationChoices({ minHours: 1, maxHours: 1.5, blockMinutes: 30 })).toEqual([1, 1.5]);
  });
  it("the settings before the price steps: half an hour to two hours", () => {
    expect(blockDurationChoices({ minHours: 0.5, maxHours: 2, blockMinutes: 30 })).toEqual([0.5, 1, 1.5, 2]);
  });
  it("starts at a whole step when the least billed is not one", () => {
    expect(blockDurationChoices({ minHours: 0.75, maxHours: 2, blockMinutes: 30 })).toEqual([1, 1.5, 2]);
  });
  it("assumes half-hour steps when the step is not set", () => {
    expect(blockDurationChoices({ minHours: null, maxHours: 1, blockMinutes: null })).toEqual([0.5, 1]);
  });
  it("offers nothing without a longest booking", () => {
    expect(blockDurationChoices({ minHours: 1, maxHours: null, blockMinutes: 30 })).toEqual([]);
    expect(blockDurationChoices({ minHours: 2, maxHours: 1, blockMinutes: 30 })).toEqual([]);
  });
});

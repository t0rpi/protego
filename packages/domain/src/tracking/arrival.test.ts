import { describe, expect, it } from "vitest";
import { arrivalMinutes } from "./arrival";

const T0 = Date.UTC(2026, 11, 18, 1, 0, 0);
const at = (meters: number, secondsLater = 0) => ({ meters, atMs: T0 + secondsLater * 1000 });

describe("arrivalMinutes", () => {
  it("assumes a usual city speed for a car that has just been seen", () => {
    // 1.2 km at 6 m/s in a straight line is 200 s: four minutes, rounded up.
    expect(arrivalMinutes({ first: at(1200), latest: at(1200), travel: "car", nowMs: T0 })).toBe(4);
    expect(arrivalMinutes({ first: at(3600), latest: at(3600), travel: "car", nowMs: T0 })).toBe(10);
  });

  it("never says less than a minute", () => {
    expect(arrivalMinutes({ first: at(120), latest: at(120), travel: "car", nowMs: T0 })).toBe(1);
  });

  it("says nothing when the agent is a few steps away", () => {
    expect(arrivalMinutes({ first: at(900), latest: at(40, 120), travel: "car", nowMs: T0 + 120000 })).toBeNull();
  });

  it("follows the car's own pace as it is watched", () => {
    // Fast: 1500 m covered in 100 s. The assumption (90 s at 6 m/s) is
    // blended in: (540 + 1500) / 190 = 10.7 m/s; 1500 m left is 140 s.
    expect(arrivalMinutes({ first: at(3000), latest: at(1500, 100), travel: "car", nowMs: T0 + 100000 })).toBe(3);
    // Stuck: nothing covered in four minutes. (540 + 0) / 330 = 1.6 m/s;
    // 1200 m left is 733 s.
    expect(arrivalMinutes({ first: at(1200), latest: at(1200, 240), travel: "car", nowMs: T0 + 240000 })).toBe(13);
  });

  it("does not count a detour away from the meeting point as progress, nor as negative", () => {
    const away = arrivalMinutes({ first: at(1000), latest: at(1300, 60), travel: "car", nowMs: T0 + 60000 });
    const still = arrivalMinutes({ first: at(1300), latest: at(1300, 60), travel: "car", nowMs: T0 + 60000 });
    expect(away).toBe(still);
  });

  it("says no time for an agent on foot or by unknown means until they are seen moving", () => {
    expect(arrivalMinutes({ first: at(800), latest: at(800), travel: "unknown", nowMs: T0 })).toBeNull();
    // Watched long enough but hardly moved.
    expect(arrivalMinutes({ first: at(800), latest: at(760, 60), travel: "unknown", nowMs: T0 + 60000 })).toBeNull();
    // Moved, but watched for too short a time to tell a pace.
    expect(arrivalMinutes({ first: at(800), latest: at(650, 20), travel: "unknown", nowMs: T0 + 20000 })).toBeNull();
  });

  it("uses the pace seen, whatever the means", () => {
    // Walking: 120 m in 90 s is 1.33 m/s; 680 m left is 510 s.
    expect(arrivalMinutes({ first: at(800), latest: at(680, 90), travel: "unknown", nowMs: T0 + 90000 })).toBe(9);
    // Driving: 900 m in 90 s is 10 m/s; 2100 m left is 210 s.
    expect(arrivalMinutes({ first: at(3000), latest: at(2100, 90), travel: "unknown", nowMs: T0 + 90000 })).toBe(4);
  });

  it("says nothing from a position that is too old", () => {
    expect(arrivalMinutes({ first: at(1200), latest: at(1200), travel: "car", nowMs: T0 + 121000 })).toBeNull();
    expect(arrivalMinutes({ first: at(1200), latest: at(1200), travel: "car", nowMs: T0 + 119000 })).toBe(4);
  });

  it("rounds to five minutes above a quarter of an hour and gives up beyond an hour and a half", () => {
    // 7.9 km at 6 m/s is 1317 s: 22 minutes, said as 20.
    expect(arrivalMinutes({ first: at(7900), latest: at(7900), travel: "car", nowMs: T0 })).toBe(20);
    // 5.4 km is exactly 15 minutes: still said to the minute.
    expect(arrivalMinutes({ first: at(5400), latest: at(5400), travel: "car", nowMs: T0 })).toBe(15);
    expect(arrivalMinutes({ first: at(40000), latest: at(40000), travel: "car", nowMs: T0 })).toBeNull();
  });

  it("is not thrown by a position that jumps", () => {
    // 5 km "covered" in 10 s: capped at 20 m/s in a straight line.
    // (540 + 5000) / 100 = 55 m/s -> 20 m/s; 1000 m left is 50 s.
    expect(arrivalMinutes({ first: at(6000), latest: at(1000, 10), travel: "car", nowMs: T0 + 10000 })).toBe(1);
    expect(arrivalMinutes({ first: at(Number.NaN), latest: at(1000), travel: "car", nowMs: T0 })).toBeNull();
  });
});

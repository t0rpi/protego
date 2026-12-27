import { describe, expect, it } from "vitest";
import {
  isTimeToSendPosition,
  isTrackingOverRefusal,
  newestPosition,
  TRACKED_MISSION_STATUSES,
} from "./background";
import { TRACKING_PERSIST_INTERVAL_SECONDS } from "./constants";

const at = (latitude: number, longitude: number, timestamp: number) => ({
  coords: { latitude, longitude },
  timestamp,
});

describe("newestPosition", () => {
  it("is null for nothing", () => {
    expect(newestPosition(null)).toBeNull();
    expect(newestPosition(undefined)).toBeNull();
    expect(newestPosition([])).toBeNull();
  });

  it("takes the newest of a batch, whatever its order", () => {
    expect(
      newestPosition([at(47.05, 21.92, 1000), at(47.06, 21.93, 3000), at(47.07, 21.94, 2000)])
    ).toEqual({
      lat: 47.06,
      lng: 21.93,
    });
  });

  it("skips what is not a place on the globe", () => {
    expect(newestPosition([at(47.05, 21.92, 1000), at(Number.NaN, 21.93, 5000)])).toEqual({
      lat: 47.05,
      lng: 21.92,
    });
    expect(newestPosition([at(91, 21.93, 5000), at(47.05, 181, 6000)])).toBeNull();
    expect(newestPosition([at(Number.POSITIVE_INFINITY, 0, 1)])).toBeNull();
  });

  it("survives a malformed entry", () => {
    const broken = [{ timestamp: 9 } as unknown as ReturnType<typeof at>, at(47.05, 21.92, 1)];
    expect(newestPosition(broken)).toEqual({ lat: 47.05, lng: 21.92 });
  });
});

describe("isTimeToSendPosition", () => {
  const interval = TRACKING_PERSIST_INTERVAL_SECONDS * 1000;

  it("sends the first one at once", () => {
    expect(isTimeToSendPosition(null, 123)).toBe(true);
  });

  it("holds back what comes too soon", () => {
    expect(isTimeToSendPosition(10_000, 10_000 + 1000)).toBe(false);
    expect(isTimeToSendPosition(10_000, 10_000 + interval - 1500)).toBe(false);
  });

  it("sends once the interval has passed, with a second of slack", () => {
    expect(isTimeToSendPosition(10_000, 10_000 + interval - 1000)).toBe(true);
    expect(isTimeToSendPosition(10_000, 10_000 + interval)).toBe(true);
    expect(isTimeToSendPosition(10_000, 10_000 + 10 * interval)).toBe(true);
  });
});

describe("isTrackingOverRefusal", () => {
  it("knows the server's two refusals", () => {
    expect(
      isTrackingOverRefusal("mission 1f0c is not in an active tracking window (status=completed)")
    ).toBe(true);
    expect(
      isTrackingOverRefusal("only the assigned agent can record a location for this mission")
    ).toBe(true);
  });

  it("does not stop for anything else", () => {
    expect(isTrackingOverRefusal("TypeError: Network request failed")).toBe(false);
    expect(isTrackingOverRefusal("JWT expired")).toBe(false);
    expect(isTrackingOverRefusal("")).toBe(false);
    expect(isTrackingOverRefusal(null)).toBe(false);
    expect(isTrackingOverRefusal(undefined)).toBe(false);
  });
});

describe("TRACKED_MISSION_STATUSES", () => {
  it("are the stages the server takes positions in", () => {
    expect([...TRACKED_MISSION_STATUSES]).toEqual(["enroute", "arrived", "active"]);
  });
});

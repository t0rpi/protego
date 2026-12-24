import { describe, expect, it } from "vitest";
import { offerDistanceKm } from "./offer-distance";

// The centre of Oradea, and points north of it (one degree of latitude is about 111 km).
const here = { lat: 47.06, lng: 21.93 };
const north = (km: number) => ({ lat: 47.06 + km / 111.19, lng: 21.93 });

describe("offerDistanceKm", () => {
  it("says whole kilometres", () => {
    expect(offerDistanceKm(here, north(3))).toBe(3);
    expect(offerDistanceKm(here, north(3.4))).toBe(3);
    expect(offerDistanceKm(here, north(3.6))).toBe(4);
    expect(offerDistanceKm(here, north(17.2))).toBe(17);
  });

  it("never says less than one kilometre: the area itself is that wide", () => {
    expect(offerDistanceKm(here, here)).toBe(1);
    expect(offerDistanceKm(here, north(0.3))).toBe(1);
  });

  it("is the same from either end", () => {
    expect(offerDistanceKm(north(5), here)).toBe(offerDistanceKm(here, north(5)));
  });

  it("says nothing when the agent's position or the area is not known", () => {
    expect(offerDistanceKm(null, here)).toBeNull();
    expect(offerDistanceKm(here, null)).toBeNull();
    expect(offerDistanceKm(undefined, undefined)).toBeNull();
    expect(offerDistanceKm({ lat: Number.NaN, lng: 21.93 }, here)).toBeNull();
    expect(offerDistanceKm(here, { lat: 147, lng: 21.93 })).toBeNull();
  });
});

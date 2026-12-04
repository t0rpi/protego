import { describe, expect, it } from "vitest";
import { addressPrecision, withStreetNumber } from "./precision";

describe("addressPrecision", () => {
  it("a street without a number is only street-level", () => {
    expect(addressPrecision(["route", "geocode"])).toBe("street");
  });

  it("a numbered address is exact", () => {
    expect(addressPrecision(["street_address", "geocode"])).toBe("exact");
    expect(addressPrecision(["premise", "geocode"])).toBe("exact");
  });

  it("a named place is exact", () => {
    expect(addressPrecision(["airport", "establishment", "point_of_interest"])).toBe("exact");
    expect(addressPrecision(["lodging", "establishment", "point_of_interest"])).toBe("exact");
  });

  it("a city, a district or a postal code is an area, not an address", () => {
    expect(addressPrecision(["locality", "political", "geocode"])).toBe("area");
    expect(addressPrecision(["neighborhood", "political", "geocode"])).toBe("area");
    expect(addressPrecision(["postal_code", "geocode"])).toBe("area");
  });

  it("a geocoded street is exact once Google matched the number", () => {
    expect(addressPrecision(["route"], true)).toBe("exact");
  });

  it("a street Google could not match to the number stays street-level", () => {
    expect(addressPrecision(["route"], false)).toBe("street");
  });

  it("an address with no recorded types is accepted as before", () => {
    expect(addressPrecision([])).toBe("exact");
  });
});

describe("withStreetNumber", () => {
  it("puts the number right after the street name", () => {
    expect(withStreetNumber("Strada Alexandru Cazaban, Oradea, România", "59")).toBe(
      "Strada Alexandru Cazaban 59, Oradea, România"
    );
  });

  it("keeps letters and slashes in the number", () => {
    expect(withStreetNumber("Calea Aradului, Oradea, România", " 12A ")).toBe("Calea Aradului 12A, Oradea, România");
  });

  it("handles an address with no comma", () => {
    expect(withStreetNumber("Strada Republicii", "10")).toBe("Strada Republicii 10");
  });

  it("leaves the address alone when no number is given", () => {
    expect(withStreetNumber("Strada Republicii, Oradea", "  ")).toBe("Strada Republicii, Oradea");
  });
});

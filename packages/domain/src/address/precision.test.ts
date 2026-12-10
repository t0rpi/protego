import { describe, expect, it } from "vitest";
import { addressPrecision, pinAddress, withStreetNumber } from "./precision";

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

describe("pinAddress", () => {
  const code = { formatted_address: "2XP9+J3 Oradea, România", place_id: "code", types: ["plus_code"] };
  const street = { formatted_address: "Strada Ogorului, Oradea, România", place_id: "street", types: ["route"] };
  const door = {
    formatted_address: "Strada Republicii 10, Oradea, România",
    place_id: "door",
    types: ["street_address"],
    has_street_number: true,
  };
  const hotel = {
    formatted_address: "Hotel Continental, Aleea Ștrandului 1, Oradea",
    place_id: "hotel",
    types: ["lodging", "establishment", "point_of_interest"],
  };
  const district = { formatted_address: "Rogerius, Oradea, România", place_id: "district", types: ["sublocality", "political"] };
  const city = { formatted_address: "Oradea, România", place_id: "city", types: ["locality", "political"] };
  const commune = {
    formatted_address: "Sânmartin, România",
    place_id: "commune",
    types: ["administrative_area_level_4", "political"],
  };

  it("uses the first answer when it is an address", () => {
    expect(pinAddress([door, street, code, city])).toEqual({ place: door, near: false });
  });

  it("uses a named place as it is", () => {
    expect(pinAddress([hotel, door, city])).toEqual({ place: hotel, near: false });
  });

  it("uses a street the pin stands on, without calling it near", () => {
    expect(pinAddress([street, code, city])).toEqual({ place: street, near: false });
  });

  it("where Google only has a code, names the nearest street and says it is near", () => {
    expect(pinAddress([code, street, district, city])).toEqual({ place: street, near: true });
    expect(pinAddress([code, door, city])).toEqual({ place: door, near: true });
  });

  it("gives nothing when no answer is a place an agent can be sent to", () => {
    expect(pinAddress([code, district, city])).toBeNull();
    expect(pinAddress([city])).toBeNull();
    expect(pinAddress([])).toBeNull();
  });

  it("does not take an area type it does not know for an address", () => {
    expect(pinAddress([code, commune])).toBeNull();
    expect(pinAddress([{ formatted_address: "?", place_id: "bare" }])).toBeNull();
  });
});

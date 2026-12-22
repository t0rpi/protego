import { describe, expect, it } from "vitest";
import {
  isSavedAs,
  placeToSave,
  quickPlaceFromSuggestions,
  quickPlacesFor,
  recentDestinations,
  savedPlaceAsAddress,
  type ConfirmedPlace,
  type SavedPlace,
} from "./saved-places";

const door: ConfirmedPlace = {
  address: "Strada Republicii 10, Oradea, România",
  placeId: "p-door",
  precision: "exact",
  numberStatus: null,
  point: { lat: 47.06, lng: 21.93 },
};
const home: SavedPlace = { kind: "home", address: door.address, place_id: "p-door", lat: 47.06, lng: 21.93, precision: "exact" };

describe("placeToSave", () => {
  it("keeps what the booking confirmed", () => {
    expect(placeToSave("home", door)).toEqual(home);
  });

  it("saves an address picked from the suggestions, which has no point", () => {
    expect(placeToSave("work", { ...door, point: null })).toEqual({ ...home, kind: "work", lat: null, lng: null });
  });

  it("saves a street whose number was asked about", () => {
    expect(placeToSave("home", { ...door, precision: "street", numberStatus: "notFound" })?.precision).toBe("street");
  });

  it("refuses what the booking would not go on with", () => {
    expect(placeToSave("home", { ...door, placeId: null })).toBeNull();
    expect(placeToSave("home", { ...door, precision: "area" })).toBeNull();
    expect(placeToSave("home", { ...door, precision: "street", numberStatus: null })).toBeNull();
    expect(placeToSave("home", { ...door, address: "  " })).toBeNull();
  });
});

describe("savedPlaceAsAddress", () => {
  it("is a confirmed address with nothing left to look up", () => {
    expect(savedPlaceAsAddress(home)).toEqual({
      address: door.address,
      placeId: "p-door",
      precision: "exact",
      numberStatus: null,
      point: { lat: 47.06, lng: 21.93 },
    });
  });

  it("does not ask for the number of a saved street again", () => {
    const street = savedPlaceAsAddress({ ...home, precision: "street", lat: null, lng: null });
    expect(street.numberStatus).toBe("notFound");
    expect(street.point).toBeNull();
  });
});

describe("isSavedAs", () => {
  it("is true only for the same place saved as that kind", () => {
    expect(isSavedAs([home], "home", door)).toBe(true);
    expect(isSavedAs([home], "work", door)).toBe(false);
    expect(isSavedAs([home], "home", { ...door, placeId: "p-other" })).toBe(false);
    expect(isSavedAs([], "home", door)).toBe(false);
  });
});

describe("quickPlacesFor", () => {
  const setting = {
    Oradea: [
      { key: "station", query: " Gara Oradea " },
      { key: "airport", query: "Aeroportul Oradea" },
      { key: "port", query: "Portul" },
      { key: "station", query: "A doua gară" },
      { key: "airport" },
      null,
    ],
  };

  it("reads the city's station and airport, each once", () => {
    expect(quickPlacesFor(setting, "Oradea")).toEqual([
      { key: "station", query: "Gara Oradea" },
      { key: "airport", query: "Aeroportul Oradea" },
    ]);
  });

  it("is empty for another city and for anything not shaped like the setting", () => {
    expect(quickPlacesFor(setting, "Cluj-Napoca")).toEqual([]);
    expect(quickPlacesFor(null, "Oradea")).toEqual([]);
    expect(quickPlacesFor("Oradea", "Oradea")).toEqual([]);
    expect(quickPlacesFor({ Oradea: "Gara" }, "Oradea")).toEqual([]);
  });
});

describe("recentDestinations", () => {
  const rows = [
    { destination_address: "Aeroportul Oradea, Calea Aradului, Oradea" },
    { destination_address: "Strada Republicii 10, Oradea, România" },
    { destination_address: null },
    { destination_address: "aeroportul oradea, calea aradului, oradea" },
    { destination_address: "Gara Oradea, Oradea" },
    { destination_address: "Piața Unirii 5, Oradea" },
    { destination_address: "Strada Primăriei 2, Oradea" },
  ];

  it("lists the latest ones, each once, newest first, three at most", () => {
    expect(recentDestinations(rows, [])).toEqual([
      "Aeroportul Oradea, Calea Aradului, Oradea",
      "Strada Republicii 10, Oradea, România",
      "Gara Oradea, Oradea",
    ]);
  });

  it("leaves out what is already offered as a saved place", () => {
    expect(recentDestinations(rows, [home])).toEqual([
      "Aeroportul Oradea, Calea Aradului, Oradea",
      "Gara Oradea, Oradea",
      "Piața Unirii 5, Oradea",
    ]);
  });

  it("is empty for a client with no missions", () => {
    expect(recentDestinations([], [home])).toEqual([]);
  });
});

describe("quickPlaceFromSuggestions", () => {
  const station = { place_id: "p-station", description: "Gara Oradea, Piața București, Oradea, România", types: ["train_station", "transit_station", "point_of_interest", "establishment"] };
  const district = { place_id: "p-district", description: "Olosig, Oradea, România", types: ["neighborhood", "political"] };
  const street = { place_id: "p-street", description: "Strada Gării, Oradea, România", types: ["route"] };

  it("takes the first suggestion, under the name the search gives it", () => {
    expect(quickPlaceFromSuggestions([station, { ...station, place_id: "p-west", description: "Gara Oradea Vest, Oradea, România" }])).toEqual({
      address: "Gara Oradea, Piața București, Oradea, România",
      placeId: "p-station",
      precision: "exact",
      numberStatus: null,
      point: null,
    });
  });

  it("skips a district and a bare street for the first place an agent can be sent to", () => {
    expect(quickPlaceFromSuggestions([district, street, station])?.placeId).toBe("p-station");
  });

  it("is null when nothing suggested is such a place", () => {
    expect(quickPlaceFromSuggestions([district, street])).toBeNull();
    expect(quickPlaceFromSuggestions([])).toBeNull();
    expect(quickPlaceFromSuggestions([{ place_id: "", description: "Gara" }])).toBeNull();
  });
});

import { describe, expect, it } from "vitest";
import {
  composePlaceDetails,
  EMPTY_PLACE_DETAILS,
  keepsPlaceDetails,
  parsePlaceDetails,
  PLACE_DETAILS_MAX_LENGTH,
  rememberedPlaceDetails,
} from "./details";

describe("composePlaceDetails", () => {
  it("stores nothing for a form nobody touched", () => {
    expect(composePlaceDetails(EMPTY_PLACE_DETAILS)).toBe("");
  });

  it("keeps a plain note as it was written when no kind is chosen", () => {
    expect(composePlaceDetails({ ...EMPTY_PLACE_DETAILS, note: "  la poarta din spate " })).toBe("la poarta din spate");
  });

  it("says a house is a house, with what to look for", () => {
    expect(composePlaceDetails({ ...EMPTY_PLACE_DETAILS, kind: "house" })).toBe("Casă");
    expect(composePlaceDetails({ ...EMPTY_PLACE_DETAILS, kind: "house", note: "poarta verde" })).toBe("Casă · poarta verde");
  });

  it("lists only the parts of a block that were filled in, in the order an agent walks them", () => {
    expect(
      composePlaceDetails({
        ...EMPTY_PLACE_DETAILS,
        kind: "block",
        block: "C4",
        stair: "B",
        floor: "3",
        flat: "12",
        intercom: "12",
      })
    ).toBe("Bloc: bl. C4, sc. B, et. 3, ap. 12, interfon 12");
    expect(composePlaceDetails({ ...EMPTY_PLACE_DETAILS, kind: "block", stair: " A ", flat: "7" })).toBe("Bloc: sc. A, ap. 7");
    expect(composePlaceDetails({ ...EMPTY_PLACE_DETAILS, kind: "block" })).toBe("Bloc");
  });

  it("adds the note after the parts of a block", () => {
    expect(composePlaceDetails({ ...EMPTY_PLACE_DETAILS, kind: "block", stair: "B", note: "cobor eu" })).toBe(
      "Bloc: sc. B · cobor eu"
    );
  });

  it("uses the text alone for any other place", () => {
    expect(composePlaceDetails({ ...EMPTY_PLACE_DETAILS, kind: "other", note: "Hotel Continental, la recepție" })).toBe(
      "Hotel Continental, la recepție"
    );
    expect(composePlaceDetails({ ...EMPTY_PLACE_DETAILS, kind: "other" })).toBe("");
  });

  it("takes a staircase typed with no kind chosen as a block", () => {
    // The block fields are on screen before any kind is chosen.
    expect(composePlaceDetails({ ...EMPTY_PLACE_DETAILS, stair: "B", intercom: "23" })).toBe("Bloc: sc. B, interfon 23");
    expect(composePlaceDetails({ ...EMPTY_PLACE_DETAILS, stair: "B", note: "ușa din spate" })).toBe(
      "Bloc: sc. B · ușa din spate"
    );
  });

  it("does not call a place a block when nothing about a block was said", () => {
    expect(composePlaceDetails({ ...EMPTY_PLACE_DETAILS, note: "poarta verde" })).toBe("poarta verde");
    expect(composePlaceDetails({ ...EMPTY_PLACE_DETAILS, kind: "other", stair: "B", note: "Hotel Astoria" })).toBe(
      "Hotel Astoria"
    );
  });

  it("ignores block fields left over from another kind", () => {
    expect(composePlaceDetails({ ...EMPTY_PLACE_DETAILS, kind: "house", block: "C4", flat: "12" })).toBe("Casă");
  });

  it("never exceeds what the mission can store", () => {
    const long = composePlaceDetails({ ...EMPTY_PLACE_DETAILS, kind: "block", stair: "B", note: "x".repeat(400) });
    expect(long.length).toBe(PLACE_DETAILS_MAX_LENGTH);
  });
});

describe("keepsPlaceDetails", () => {
  const door = { lat: 47.0722, lng: 21.9211 };

  it("keeps them when the address reads the same", () => {
    expect(keepsPlaceDetails({ address: "Strada Republicii 10, Oradea" }, { address: " Strada Republicii 10, Oradea " })).toBe(
      true
    );
  });

  it("keeps them when the pin moved a few metres, onto the right entrance", () => {
    expect(
      keepsPlaceDetails(
        { address: "Strada Republicii 10, Oradea", point: door },
        { address: "Strada Republicii 12, Oradea", point: { lat: door.lat + 0.0002, lng: door.lng } }
      )
    ).toBe(true);
  });

  it("drops them when the pin went to another building", () => {
    expect(
      keepsPlaceDetails(
        { address: "Strada Republicii 10, Oradea", point: door },
        { address: "Strada Primăriei 3, Oradea", point: { lat: door.lat + 0.002, lng: door.lng } }
      )
    ).toBe(false);
  });

  it("drops them for another address when a point is missing", () => {
    expect(
      keepsPlaceDetails({ address: "Strada Republicii 10, Oradea", point: door }, { address: "Strada Primăriei 3, Oradea" })
    ).toBe(false);
    expect(keepsPlaceDetails({ address: "Strada Republicii 10, Oradea" }, { address: "Strada Primăriei 3, Oradea" })).toBe(
      false
    );
  });
});

describe("parsePlaceDetails", () => {
  const LINES = [
    "",
    "poarta verde",
    "Casă",
    "Casă · poarta verde, câine în curte",
    "Bloc",
    "Bloc · intrarea dinspre parc",
    "Bloc: sc. B",
    "Bloc: bl. C4, sc. B, et. 3, ap. 12, interfon 23",
    "Bloc: bl. C4, interfon 23 · sun eu când cobor",
    "Hotel Astoria · recepția",
  ];

  it("reads back every line the form writes, to the same line", () => {
    for (const line of LINES) expect(composePlaceDetails(parsePlaceDetails(line))).toBe(line);
  });

  it("puts each part of a block back in its own box", () => {
    expect(parsePlaceDetails("Bloc: bl. C4, sc. B, et. 3, ap. 12, interfon 23 · sun eu")).toEqual({
      kind: "block",
      block: "C4",
      stair: "B",
      floor: "3",
      flat: "12",
      intercom: "23",
      note: "sun eu",
    });
    expect(parsePlaceDetails("Casă · poarta verde")).toEqual({ ...EMPTY_PLACE_DETAILS, kind: "house", note: "poarta verde" });
  });

  it("keeps a line it does not recognise whole, as the note", () => {
    for (const line of ["Bloc: scara B", "Bloc: sc. B, bl. C4", "Bloc: sc. ", "bloc C4 scara B", "Bloc: sc. B, sc. C"]) {
      const read = parsePlaceDetails(line);
      expect(read.kind).toBeNull();
      expect(read.note).toBe(line.trim());
      expect(composePlaceDetails(read)).toBe(line.trim());
    }
  });

  it("gives the untouched form for an empty line", () => {
    expect(parsePlaceDetails("   ")).toEqual(EMPTY_PLACE_DETAILS);
  });
});

describe("rememberedPlaceDetails", () => {
  const home = { address: "Strada Republicii 10, Oradea, România", point: { lat: 47.0611, lng: 21.9302 } };
  const earlier = [
    { address: "Calea Aradului 80, Oradea, România", point: { lat: 47.04, lng: 21.9 }, details: "Bloc: sc. A" },
    { ...home, details: null },
    { ...home, details: "Bloc: bl. C4, sc. B, interfon 23" },
    { ...home, details: "Bloc: sc. Z" },
  ];

  it("gives what was said last time at the same address, newest first", () => {
    expect(rememberedPlaceDetails(home, earlier)).toBe("Bloc: bl. C4, sc. B, interfon 23");
  });

  it("gives it for a pin a few metres away, on the same building", () => {
    const nudged = { address: "Strada Republicii 12, Oradea, România", point: { lat: 47.06125, lng: 21.9302 } };
    expect(rememberedPlaceDetails(nudged, earlier)).toBe("Bloc: bl. C4, sc. B, interfon 23");
  });

  it("gives nothing for another place: a flat number never follows the client to another building", () => {
    const other = { address: "Piața Unirii 1, Oradea, România", point: { lat: 47.055, lng: 21.928 } };
    expect(rememberedPlaceDetails(other, earlier)).toBeNull();
    expect(rememberedPlaceDetails({ address: "Piața Unirii 1, Oradea, România" }, earlier)).toBeNull();
  });

  it("gives nothing when nothing was ever said there", () => {
    expect(rememberedPlaceDetails(home, [{ ...home, details: "  " }, { ...home, details: null }])).toBeNull();
    expect(rememberedPlaceDetails(home, [])).toBeNull();
  });
});

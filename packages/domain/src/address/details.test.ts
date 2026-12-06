import { describe, expect, it } from "vitest";
import { composePlaceDetails, EMPTY_PLACE_DETAILS, PLACE_DETAILS_MAX_LENGTH } from "./details";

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

  it("ignores block fields left over from another kind", () => {
    expect(composePlaceDetails({ ...EMPTY_PLACE_DETAILS, kind: "house", block: "C4", flat: "12" })).toBe("Casă");
  });

  it("never exceeds what the mission can store", () => {
    const long = composePlaceDetails({ ...EMPTY_PLACE_DETAILS, kind: "block", stair: "B", note: "x".repeat(400) });
    expect(long.length).toBe(PLACE_DETAILS_MAX_LENGTH);
  });
});

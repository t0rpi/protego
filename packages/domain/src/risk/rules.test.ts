import { describe, expect, it } from "vitest";
import { computeRiskLevel, isThreatAnswered } from "./rules";

describe("computeRiskLevel", () => {
  it("flags high risk when a known threat is reported", () => {
    expect(computeRiskLevel({ hasKnownThreat: true, contextKind: "usual" })).toBe("high");
  });

  it("stays normal with no known threat, regardless of context kind", () => {
    for (const contextKind of ["usual", "stranger", "atm", "club"] as const) {
      expect(computeRiskLevel({ hasKnownThreat: false, contextKind })).toBe("normal");
    }
  });
});

describe("isThreatAnswered", () => {
  it("counts an answer either way", () => {
    expect(isThreatAnswered(true)).toBe(true);
    expect(isThreatAnswered(false)).toBe(true);
  });

  it("never takes no answer for an answer", () => {
    expect(isThreatAnswered(null)).toBe(false);
    expect(isThreatAnswered(undefined)).toBe(false);
  });
});

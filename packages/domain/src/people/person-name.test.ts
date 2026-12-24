import { describe, expect, it } from "vitest";
import { hasFirstAndFamilyName, normalizePersonName } from "./person-name";

describe("normalizePersonName", () => {
  it("keeps a name as it is written", () => {
    expect(normalizePersonName("Bogdan Popescu")).toBe("Bogdan Popescu");
  });

  it("tidies the spaces around and between the words", () => {
    expect(normalizePersonName("  Ana   Maria \t Ionescu ")).toBe("Ana Maria Ionescu");
  });

  it("keeps Romanian letters and a hyphen", () => {
    expect(normalizePersonName("Ștefan Țîrlea-Mărginean")).toBe("Ștefan Țîrlea-Mărginean");
  });

  it("refuses nothing, spaces alone and one letter", () => {
    expect(normalizePersonName("")).toBeNull();
    expect(normalizePersonName("   ")).toBeNull();
    expect(normalizePersonName("A")).toBeNull();
  });

  it("refuses more than 80 characters", () => {
    expect(normalizePersonName("a".repeat(80))).toBe("a".repeat(80));
    expect(normalizePersonName("a".repeat(81))).toBeNull();
  });

  it("refuses what has no letter in it", () => {
    expect(normalizePersonName("0712 345 678")).toBeNull();
    expect(normalizePersonName("--")).toBeNull();
  });
});

describe("hasFirstAndFamilyName", () => {
  it("is true for two words or more", () => {
    expect(hasFirstAndFamilyName("Bogdan Popescu")).toBe(true);
    expect(hasFirstAndFamilyName("Ana Maria Ionescu")).toBe(true);
  });

  it("is false for one word, however long", () => {
    expect(hasFirstAndFamilyName("Bogdan")).toBe(false);
    expect(hasFirstAndFamilyName("Bogdan  ")).toBe(false);
  });

  it("does not count a word without letters", () => {
    expect(hasFirstAndFamilyName("Bogdan 2")).toBe(false);
  });
});

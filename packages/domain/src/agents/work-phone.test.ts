import { describe, expect, it } from "vitest";
import { formatWorkPhone, normalizeWorkPhone, workPhoneCallUrl } from "./work-phone";

describe("normalizeWorkPhone", () => {
  it("reads a number as it is said in Romania", () => {
    expect(normalizeWorkPhone("0712 345 678")).toBe("+40712345678");
    expect(normalizeWorkPhone("0712.345.678")).toBe("+40712345678");
    expect(normalizeWorkPhone("0712-345-678")).toBe("+40712345678");
    expect(normalizeWorkPhone(" 0712345678 ")).toBe("+40712345678");
  });

  it("keeps a number already in international form", () => {
    expect(normalizeWorkPhone("+40712345678")).toBe("+40712345678");
    expect(normalizeWorkPhone("+40 712 345 678")).toBe("+40712345678");
    expect(normalizeWorkPhone("0040 712 345 678")).toBe("+40712345678");
    expect(normalizeWorkPhone("+36 30 123 4567")).toBe("+36301234567");
  });

  it("refuses what is not a phone number", () => {
    expect(normalizeWorkPhone("")).toBeNull();
    expect(normalizeWorkPhone("   ")).toBeNull();
    expect(normalizeWorkPhone("712345678")).toBeNull();
    expect(normalizeWorkPhone("0712 345")).toBeNull();
    expect(normalizeWorkPhone("+40 712 345")).toBeNull();
    expect(normalizeWorkPhone("0712 345 678 9")).toBeNull();
    expect(normalizeWorkPhone("0712 345 67a")).toBeNull();
    expect(normalizeWorkPhone("+0712345678")).toBeNull();
    expect(normalizeWorkPhone("+4071234567890123456")).toBeNull();
    expect(normalizeWorkPhone("sună-mă")).toBeNull();
  });
});

describe("workPhoneCallUrl", () => {
  it("dials only a number in the stored form", () => {
    expect(workPhoneCallUrl("+40712345678")).toBe("tel:+40712345678");
    expect(workPhoneCallUrl("0712345678")).toBeNull();
    expect(workPhoneCallUrl("javascript:alert(1)")).toBeNull();
    expect(workPhoneCallUrl(null)).toBeNull();
    expect(workPhoneCallUrl(undefined)).toBeNull();
  });
});

describe("formatWorkPhone", () => {
  it("writes a Romanian number in groups of three", () => {
    expect(formatWorkPhone("+40712345678")).toBe("+40 712 345 678");
  });

  it("leaves other numbers as stored and says nothing of what is not a number", () => {
    expect(formatWorkPhone("+36301234567")).toBe("+36301234567");
    expect(formatWorkPhone("0712345678")).toBeNull();
    expect(formatWorkPhone(null)).toBeNull();
  });
});

import { describe, expect, it } from "vitest";
import { formatMoney, formatMoneyShort } from "./money";

describe("formatMoney", () => {
  it("always shows two decimals, with a comma", () => {
    expect(formatMoney(338.8)).toBe("338,80");
    expect(formatMoney(260)).toBe("260,00");
    expect(formatMoney(0)).toBe("0,00");
  });

  it("separates thousands with a dot", () => {
    expect(formatMoney(1338.8)).toBe("1.338,80");
    expect(formatMoney(1234567.5)).toBe("1.234.567,50");
  });

  it("rounds to whole bani", () => {
    expect(formatMoney(142.999)).toBe("143,00");
    expect(formatMoney(35.004)).toBe("35,00");
  });

  it("keeps the minus sign, but never prints minus zero", () => {
    expect(formatMoney(-25)).toBe("-25,00");
    expect(formatMoney(-0.001)).toBe("0,00");
  });

  it("does not print NaN or Infinity", () => {
    expect(formatMoney(Number.NaN)).toBe("—");
    expect(formatMoney(Number.POSITIVE_INFINITY)).toBe("—");
  });
});

describe("formatMoneyShort", () => {
  it("writes whole lei without decimals", () => {
    expect(formatMoneyShort(79)).toBe("79");
    expect(formatMoneyShort(1338)).toBe("1.338");
    expect(formatMoneyShort(0)).toBe("0");
  });

  it("keeps both decimals when there are bani, never rounding the price", () => {
    expect(formatMoneyShort(338.8)).toBe("338,80");
    expect(formatMoneyShort(99.5)).toBe("99,50");
  });

  it("treats an amount that rounds to whole lei as whole", () => {
    expect(formatMoneyShort(98.999)).toBe("99");
  });

  it("does not print NaN", () => {
    expect(formatMoneyShort(Number.NaN)).toBe("—");
  });
});

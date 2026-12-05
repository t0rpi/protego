import { describe, expect, it } from "vitest";
import { formatOfferCountdown, isOfferExpired, secondsUntilOfferExpires } from "./rules";

describe("isOfferExpired", () => {
  it("is false before the expiry instant", () => {
    const now = new Date("2026-01-01T12:00:00Z");
    const expiresAt = new Date(now.getTime() + 1000).toISOString();
    expect(isOfferExpired(expiresAt, now)).toBe(false);
  });

  it("is true once now is past the expiry instant", () => {
    const now = new Date("2026-01-01T12:00:00Z");
    const expiresAt = new Date(now.getTime() - 1000).toISOString();
    expect(isOfferExpired(expiresAt, now)).toBe(true);
  });
});

describe("secondsUntilOfferExpires", () => {
  it("counts down from the full window the offer was given", () => {
    const now = new Date("2026-01-01T12:00:00Z");
    const expiresAt = new Date(now.getTime() + 180 * 1000).toISOString();
    expect(secondsUntilOfferExpires(expiresAt, now)).toBe(180);
  });

  it("floors at 0 rather than going negative", () => {
    const now = new Date("2026-01-01T12:00:00Z");
    const expiresAt = new Date(now.getTime() - 5000).toISOString();
    expect(secondsUntilOfferExpires(expiresAt, now)).toBe(0);
  });
});

describe("formatOfferCountdown", () => {
  it("shows minutes and seconds while a minute or more is left", () => {
    expect(formatOfferCountdown(180)).toBe("3:00");
    expect(formatOfferCountdown(165)).toBe("2:45");
    expect(formatOfferCountdown(60)).toBe("1:00");
  });

  it("shows seconds in the last minute", () => {
    expect(formatOfferCountdown(59)).toBe("59s");
    expect(formatOfferCountdown(0)).toBe("0s");
  });

  it("never shows a negative time", () => {
    expect(formatOfferCountdown(-4)).toBe("0s");
  });
});

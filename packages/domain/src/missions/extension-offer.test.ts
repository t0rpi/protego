import { describe, expect, it } from "vitest";
import { extensionStepAmount, parseExtensionOffer, timeAmount } from "./extension-offer";

describe("parseExtensionOffer", () => {
  it("reads the steps the server offers, with their prices", () => {
    expect(
      parseExtensionOffer({
        steps: [
          { hours: 0.5, total: 113.85 },
          { hours: 1, total: 227.7 },
        ],
        currency: "RON",
        bought_hours: 2,
        surcharge_pct: 15,
      })
    ).toEqual({
      steps: [
        { hours: 0.5, total: 113.85 },
        { hours: 1, total: 227.7 },
      ],
      boughtHours: 2,
      surchargePct: 15,
    });
  });

  it("takes one step, and numbers sent as text", () => {
    expect(
      parseExtensionOffer({ steps: [{ hours: "1", total: "180.90" }], bought_hours: "3", surcharge_pct: "15.00" })
    ).toEqual({ steps: [{ hours: 1, total: 180.9 }], boughtHours: 3, surchargePct: 15 });
  });

  it("says no surcharge when added time costs the same", () => {
    expect(parseExtensionOffer({ steps: [{ hours: 1, total: 157.3 }], bought_hours: 3, surcharge_pct: 0 })).toEqual({
      steps: [{ hours: 1, total: 157.3 }],
      boughtHours: 3,
      surchargePct: 0,
    });
    expect(parseExtensionOffer({ steps: [{ hours: 1, total: 157.3 }] })?.surchargePct).toBe(0);
  });

  it("puts the shortest step first, whatever order they came in", () => {
    const offer = parseExtensionOffer({
      steps: [
        { hours: 1, total: 198 },
        { hours: 0.5, total: 99 },
      ],
    });
    expect(offer?.steps.map((step) => step.hours)).toEqual([0.5, 1]);
  });

  it("leaves out a step with no time or no price and keeps the rest", () => {
    const offer = parseExtensionOffer({
      steps: [{ hours: 0.5 }, null, { hours: 0, total: 99 }, { hours: 1, total: -1 }, { hours: 1, total: 198 }],
    });
    expect(offer?.steps).toEqual([{ hours: 1, total: 198 }]);
  });

  it("is no offer without a step a button can show", () => {
    expect(parseExtensionOffer(null)).toBeNull();
    expect(parseExtensionOffer("99")).toBeNull();
    expect(parseExtensionOffer({ total: 99, hours: 0.5 })).toBeNull();
    expect(parseExtensionOffer({ steps: [] })).toBeNull();
    expect(parseExtensionOffer({ steps: [{ hours: "", total: 99 }] })).toBeNull();
    expect(parseExtensionOffer({ steps: "none" })).toBeNull();
  });
});

describe("timeAmount", () => {
  it("says an Escort in minutes up to two hours, like its booking screen", () => {
    expect(timeAmount(1, true)).toEqual({ unit: "minutes", count: 60 });
    expect(timeAmount(1.5, true)).toEqual({ unit: "minutes", count: 90 });
    expect(timeAmount(2, true)).toEqual({ unit: "minutes", count: 120 });
  });

  it("says a longer Escort in hours, with the minutes left over", () => {
    expect(timeAmount(3, true)).toEqual({ unit: "hours", count: 3 });
    expect(timeAmount(2.5, true)).toEqual({ unit: "mixed", hours: 2, minutes: 30 });
    expect(timeAmount(3.5, true)).toEqual({ unit: "mixed", hours: 3, minutes: 30 });
  });

  it("says a Dedicated agent in hours", () => {
    expect(timeAmount(3, false)).toEqual({ unit: "hours", count: 3 });
    expect(timeAmount(1, false)).toEqual({ unit: "hours", count: 1 });
    expect(timeAmount(3.5, false)).toEqual({ unit: "mixed", hours: 3, minutes: 30 });
  });

  it("says less than an hour in minutes", () => {
    expect(timeAmount(0.5, false)).toEqual({ unit: "minutes", count: 30 });
    expect(timeAmount(0.25, false)).toEqual({ unit: "minutes", count: 15 });
  });

  it("is nothing for nothing", () => {
    expect(timeAmount(0, true)).toEqual({ unit: "minutes", count: 0 });
    expect(timeAmount(Number.NaN, false)).toEqual({ unit: "hours", count: 0 });
  });
});

describe("extensionStepAmount", () => {
  it("names the step on a button and the time added so far", () => {
    expect(extensionStepAmount(0.5)).toEqual({ unit: "minutes", count: 30 });
    expect(extensionStepAmount(1)).toEqual({ unit: "hours", count: 1 });
    expect(extensionStepAmount(1.5)).toEqual({ unit: "mixed", hours: 1, minutes: 30 });
    expect(extensionStepAmount(2)).toEqual({ unit: "hours", count: 2 });
  });
});

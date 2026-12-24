import { describe, expect, it } from "vitest";
import {
  computeOverageQuote,
  computeQuote,
  computeSegmentQuote,
  isNightPricingWindow,
  isWeekendPricingWindow,
  OutsideServiceAreaError,
  parsePricingZones,
  pricingZoneFor,
} from "./engine";
import type { PricingConfig } from "./types";

// Mirrors the v2.3 Hourly/Escort config shape (PROTEGO_MASTERPROMPT_v2.3.md
// §17-18, §21) — coefficients kept distinct (not all equal) so the
// multiplicative-stacking test is meaningful, and small enough that the
// coefCap (1.5) test below can actually exceed it.
const baseConfig: PricingConfig = {
  base: 30,
  perHourAgent: 130,
  perHourVehicle: 50,
  perKm: 5,
  coefNight: 1.25,
  coefWeekend: 1.15,
  coefUrgent: 1.2,
  coefCap: 1.5,
  minBillingHours: 0,
  degressiveThresholdHours: 8,
  degressiveRate: 0.85,
  platformFee: 20,
  vatRate: 0.21,
  freeCancelMinutes: 60,
  minimumTotal: null,
  defaultDistanceKm: null,
  doorToDoorIncluded: false,
  waitFreeMinutes: 5,
  waitPerMinuteRate: null,
  accompanyInsideFee: null,
  accompanyInsideIncludedMinutes: 15,
  accompanyInsideHourlyThresholdMinutes: 45,
  agentMinimumPerMission: null,
  cancellationFeePct: 0.3,
  cancellationFeeMinimum: 30,
  agentSharePct: 0.55,
  vehicleIncludedKmPerHour: null,
  vehicleKmSurchargeRate: null,
  platformFeePerHour: null,
  priceIncludesVat: false,
  zones: null,
  blockMinutes: null,
  blockPriceDay: null,
  blockPriceNight: null,
  blockGraceMinutes: 0,
  vehicleBlockPrice: null,
  routeStopFee: null,
};

describe("computeQuote — Escort/Hourly (hourly agent rate)", () => {
  it("computes a basic protego-vehicle hourly quote with platform fee and VAT", () => {
    const quote = computeQuote(
      { serviceKey: "hourly", agentCount: 1, hours: 2, mobility: "protego_vehicle" },
      baseConfig
    );
    // agent: 1 * 130 * 2 = 260; vehicle: 2 * 50 = 100; platform: 20
    // subtotal = 380; vat = 79.80; total = 459.80
    expect(quote.lines).toEqual([
      { label: "agent", amount: 260 },
      { label: "vehicle", amount: 100 },
      { label: "platform_fee", amount: 20 },
      { label: "vat", amount: 79.8 },
    ]);
    expect(quote.total).toBe(459.8);
    expect(quote.laborComponent).toBe(260);
  });

  it("enforces the minimum billing hours (Escort 1h, Hourly 2h — business-rules.md decisions #8/#11)", () => {
    const config = { ...baseConfig, minBillingHours: 1 };
    const quote = computeQuote(
      { serviceKey: "escort", agentCount: 1, hours: 0.25, mobility: "on_foot" },
      config
    );
    // billed as 1h even though only 0.25h was requested
    expect(quote.lines.find((l) => l.label === "agent")?.amount).toBe(130);
  });

  it("applies the degressive rate only to hours beyond the threshold", () => {
    const quote = computeQuote(
      { serviceKey: "hourly", agentCount: 1, hours: 10, mobility: "on_foot" },
      baseConfig
    );
    // 8h normal + 2h at 0.85 discount: 130 * (8 + 2*0.85) = 130 * 9.7 = 1261
    expect(quote.lines.find((l) => l.label === "agent")?.amount).toBe(1261);
  });

  it("stacks night/weekend/urgent coefficients multiplicatively, under the cap", () => {
    const quote = computeQuote(
      {
        serviceKey: "hourly",
        agentCount: 1,
        hours: 1,
        mobility: "on_foot",
        isNight: true,
        isWeekend: true,
        isUrgent: false,
      },
      baseConfig
    );
    // 130 * 1.25 * 1.15 = 186.875 -> rounds to 186.88 (under the 1.5 cap: 1.4375)
    expect(quote.lines.find((l) => l.label === "agent")?.amount).toBe(186.88);
  });

  it("caps the combined coefficient at coefCap (v2.3 §21) even if the raw product exceeds it", () => {
    const quote = computeQuote(
      {
        serviceKey: "hourly",
        agentCount: 1,
        hours: 1,
        mobility: "on_foot",
        isNight: true,
        isWeekend: true,
        isUrgent: true,
      },
      baseConfig
    );
    // raw = 1.25 * 1.15 * 1.2 = 1.725, capped at 1.5 -> 130 * 1.5 = 195
    expect(quote.lines.find((l) => l.label === "agent")?.amount).toBe(195);
  });

  it("shows a zero-amount client_vehicle line instead of a vehicle charge", () => {
    const quote = computeQuote(
      { serviceKey: "hourly", agentCount: 1, hours: 2, mobility: "client_vehicle" },
      baseConfig
    );
    expect(quote.lines.find((l) => l.label === "client_vehicle")).toEqual({
      label: "client_vehicle",
      amount: 0,
    });
    expect(quote.lines.find((l) => l.label === "vehicle")).toBeUndefined();
  });

  it("scales agent cost with agent_count", () => {
    const quote = computeQuote(
      { serviceKey: "hourly", agentCount: 3, hours: 2, mobility: "on_foot" },
      baseConfig
    );
    expect(quote.lines.find((l) => l.label === "agent")?.amount).toBe(3 * 130 * 2);
  });
});

describe("computeQuote — Protect Ride (flat + per-km, vehicle bundled)", () => {
  it("computes base + distance with no separate agent or vehicle line (v2.3 §16/§19)", () => {
    const quote = computeQuote(
      { serviceKey: "protect_ride", agentCount: 1, hours: 0, km: 15, mobility: "protego_vehicle" },
      baseConfig
    );
    // base: 30; distance: 15*5 = 75; labor = 105 (above the 60 lei floor); platform: 20
    // subtotal = 125; vat = 26.25; total = 151.25
    expect(quote.lines).toEqual([
      { label: "base", amount: 30 },
      { label: "distance", amount: 75 },
      { label: "platform_fee", amount: 20 },
      { label: "vat", amount: 26.25 },
    ]);
    expect(quote.total).toBe(151.25);
    expect(quote.laborComponent).toBe(105);
    expect(quote.lines.find((l) => l.label === "agent")).toBeUndefined();
    expect(quote.lines.find((l) => l.label === "vehicle")).toBeUndefined();
  });

  it("applies the minimum_total floor (60 lei) for a short ride", () => {
    const config = { ...baseConfig, minimumTotal: 60 };
    const quote = computeQuote(
      { serviceKey: "protect_ride", agentCount: 1, hours: 0, km: 2, mobility: "protego_vehicle" },
      config
    );
    // base 30 + distance 10 = 40, below the 60 floor -> +20 adjustment
    expect(quote.lines.find((l) => l.label === "minimum_adjustment")?.amount).toBe(20);
    expect(quote.laborComponent).toBe(60);
  });

  it("falls back to defaultDistanceKm (flagged as an estimate) when km is left blank", () => {
    const config = { ...baseConfig, defaultDistanceKm: 8 };
    const quote = computeQuote(
      { serviceKey: "protect_ride", agentCount: 1, hours: 0, mobility: "protego_vehicle" },
      config
    );
    // base 30; distance 8*5 = 40 (estimated); labor = 70
    expect(quote.lines).toEqual([
      { label: "base", amount: 30 },
      { label: "distance_estimated", amount: 40 },
      { label: "platform_fee", amount: 20 },
      { label: "vat", amount: 18.9 },
    ]);
    expect(quote.laborComponent).toBe(70);
  });

  it("charges base-fare-only when km is blank and no defaultDistanceKm is configured", () => {
    const quote = computeQuote(
      { serviceKey: "protect_ride", agentCount: 1, hours: 0, mobility: "protego_vehicle" },
      baseConfig
    );
    expect(quote.lines.find((l) => l.label === "distance")).toBeUndefined();
    expect(quote.lines.find((l) => l.label === "distance_estimated")).toBeUndefined();
    expect(quote.laborComponent).toBe(30);
  });

  it("shows door-to-door as an included (0 lei) line when configured", () => {
    const config = { ...baseConfig, doorToDoorIncluded: true };
    const quote = computeQuote(
      { serviceKey: "protect_ride", agentCount: 1, hours: 0, km: 15, mobility: "protego_vehicle" },
      config
    );
    expect(quote.lines.find((l) => l.label === "door_to_door_included")).toEqual({
      label: "door_to_door_included",
      amount: 0,
    });
    expect(quote.laborComponent).toBe(105); // door-to-door adds no cost
  });

  it("charges wait_at_destination only past the free minutes", () => {
    const config = { ...baseConfig, waitFreeMinutes: 5, waitPerMinuteRate: 2 };
    const quote = computeQuote(
      {
        serviceKey: "protect_ride",
        agentCount: 1,
        hours: 0,
        km: 15,
        mobility: "protego_vehicle",
        waitMinutes: 20,
      },
      config
    );
    // 20 - 5 free = 15 billable * 2 lei = 30
    expect(quote.lines.find((l) => l.label === "wait_at_destination")?.amount).toBe(30);
    expect(quote.laborComponent).toBe(105 + 30);
  });

  it("does not add a wait_at_destination line when within the free window", () => {
    const config = { ...baseConfig, waitFreeMinutes: 5, waitPerMinuteRate: 2 };
    const quote = computeQuote(
      {
        serviceKey: "protect_ride",
        agentCount: 1,
        hours: 0,
        km: 15,
        mobility: "protego_vehicle",
        waitMinutes: 3,
      },
      config
    );
    expect(quote.lines.find((l) => l.label === "wait_at_destination")?.amount).toBe(0);
  });

  it("charges only the flat accompany_inside fee within the included minutes", () => {
    const config = { ...baseConfig, accompanyInsideFee: 25, accompanyInsideIncludedMinutes: 15 };
    const quote = computeQuote(
      { serviceKey: "protect_ride", agentCount: 1, hours: 0, km: 15, mobility: "protego_vehicle", accompanyMinutes: 10 },
      config
    );
    expect(quote.lines.find((l) => l.label === "accompany_inside")?.amount).toBe(25);
    expect(quote.laborComponent).toBe(105 + 25);
  });

  it("charges the flat fee plus per-minute overage past the included minutes (2026-08-04)", () => {
    const config = {
      ...baseConfig,
      accompanyInsideFee: 25,
      accompanyInsideIncludedMinutes: 15,
      waitPerMinuteRate: 2,
    };
    const quote = computeQuote(
      { serviceKey: "protect_ride", agentCount: 1, hours: 0, km: 15, mobility: "protego_vehicle", accompanyMinutes: 40 },
      config
    );
    // 25 flat + (40-15)*2 = 25 + 50 = 75
    expect(quote.lines.find((l) => l.label === "accompany_inside")?.amount).toBe(75);
    expect(quote.laborComponent).toBe(105 + 75);
  });
});

describe("computeQuote — Escort/Hourly vehicle km surcharge (2026-08-04)", () => {
  it("adds a vehicle_km_surcharge line only when driving exceeds the included allowance", () => {
    const config = { ...baseConfig, vehicleIncludedKmPerHour: 25, vehicleKmSurchargeRate: 2 };
    const quote = computeQuote(
      { serviceKey: "escort", agentCount: 1, hours: 3, km: 100, mobility: "protego_vehicle" },
      config
    );
    // included = 25*3 = 75km; surcharge = (100-75)*2 = 50
    expect(quote.lines.find((l) => l.label === "vehicle_km_surcharge")?.amount).toBe(50);
    // vehicle line itself should include the surcharge (150 base + 50 surcharge)
    expect(quote.lines.find((l) => l.label === "vehicle")?.amount).toBe(150);
    // surcharge stays out of labor_component — vehicle revenue is the company's
    expect(quote.laborComponent).toBe(quote.lines.find((l) => l.label === "agent")?.amount);
  });

  it("does not add a surcharge line when driving stays within the included allowance", () => {
    const config = { ...baseConfig, vehicleIncludedKmPerHour: 25, vehicleKmSurchargeRate: 2 };
    const quote = computeQuote(
      { serviceKey: "escort", agentCount: 1, hours: 3, km: 50, mobility: "protego_vehicle" },
      config
    );
    expect(quote.lines.find((l) => l.label === "vehicle_km_surcharge")).toBeUndefined();
  });
});

describe("computeQuote — Escort/Hourly platform fee scaling (2026-08-04)", () => {
  it("stays at the flat platform fee up to ~4 hours", () => {
    const config = { ...baseConfig, platformFeePerHour: 5 };
    const quote = computeQuote({ serviceKey: "hourly", agentCount: 1, hours: 4, mobility: "on_foot" }, config);
    // 5*4=20, matches the flat floor exactly
    expect(quote.lines.find((l) => l.label === "platform_fee")?.amount).toBe(20);
  });

  it("scales past ~4 hours", () => {
    const config = { ...baseConfig, platformFeePerHour: 5 };
    const quote = computeQuote({ serviceKey: "hourly", agentCount: 1, hours: 8, mobility: "on_foot" }, config);
    expect(quote.lines.find((l) => l.label === "platform_fee")?.amount).toBe(40);
  });

  it("stays flat for Protect Ride regardless of platformFeePerHour", () => {
    const config = { ...baseConfig, platformFeePerHour: 5 };
    const quote = computeQuote(
      { serviceKey: "protect_ride", agentCount: 1, hours: 0, km: 15, mobility: "protego_vehicle" },
      config
    );
    expect(quote.lines.find((l) => l.label === "platform_fee")?.amount).toBe(20);
  });
});

describe("computeOverageQuote", () => {
  it("bills only the incremental agent time + VAT, no platform fee or vehicle line", () => {
    const overage = computeOverageQuote(1, { agentCount: 1 }, baseConfig);
    expect(overage.lines).toEqual([
      { label: "overage", amount: 130 },
      { label: "vat", amount: 27.3 },
    ]);
    expect(overage.total).toBe(157.3);
    expect(overage.laborComponent).toBe(130);
  });
});

// Chained rides (2026-08-04 founder decision) — mirrors the live-DB
// verification of compute_segment_quote() (supabase/migrations/
// 20260804120002_mission_segments.sql): wait_free_minutes=5,
// wait_per_minute_rate=2, per_km=5, consumed=20min, new leg=10km ->
// billable 15min*2=30 wait + 10km*5*1=50 distance = 80 subtotal,
// *1.21 VAT = 96.80.
describe("computeSegmentQuote — chained rides (2026-08-04)", () => {
  const segmentConfig = { ...baseConfig, waitFreeMinutes: 5, waitPerMinuteRate: 2 };

  it("bills only the wait overage and the new leg's distance, no base fare and no platform fee", () => {
    const quote = computeSegmentQuote({ consumedWaitMinutes: 20, newKm: 10 }, segmentConfig);

    expect(quote.total).toBe(96.8);
    expect(quote.laborComponent).toBe(80);
    expect(quote.lines).toEqual([
      { label: "wait_at_destination", amount: 30 },
      { label: "distance", amount: 50 },
      { label: "vat", amount: 16.8 },
    ]);
  });

  it("consuming only the free minutes charges nothing for wait, just the distance", () => {
    const quote = computeSegmentQuote({ consumedWaitMinutes: 5, newKm: 4 }, segmentConfig);

    const waitLine = quote.lines.find((l) => l.label === "wait_at_destination");
    expect(waitLine?.amount).toBe(0);
    expect(quote.total).toBe(24.2); // 4km*5=20, +21% VAT = 24.20
  });

  it("applies the same night/weekend/urgent coefficient (capped) to the distance leg as any other Protect Ride leg", () => {
    const quote = computeSegmentQuote(
      { consumedWaitMinutes: 0, newKm: 10, isNight: true, isWeekend: true, isUrgent: true },
      segmentConfig
    );
    // raw 1.25*1.15*1.2=1.725, capped at coefCap=1.5 -> 10*5*1.5=75 distance
    expect(quote.lines.find((l) => l.label === "distance")?.amount).toBe(75);
  });
});

// The windows are Romanian hours, whatever time zone the code runs in
// (CI runs on UTC; a phone can be set to anything). Every instant below
// is written with Romania's own offset — +03:00 in summer, +02:00 in
// winter — so the hour in the literal is the Romanian wall-clock hour.
// Same cases as supabase/tests/database/30_pricing_local_time.sql.
//
// 2026-08-03 is a confirmed Monday (used as the ISO week anchor
// elsewhere in this project's pgTAP fixtures) — so 08-07 is Friday,
// 08-08 Saturday, 08-09 Sunday, 08-10 the following Monday.
describe("isWeekendPricingWindow (v2.3 §21: Fri 20:00 -> Sun 24:00, Romanian time)", () => {
  it("is false on Friday before 20:00", () => {
    expect(isWeekendPricingWindow(new Date("2026-08-07T19:59:00+03:00"))).toBe(false);
  });

  it("is true on Friday at/after 20:00", () => {
    expect(isWeekendPricingWindow(new Date("2026-08-07T20:00:00+03:00"))).toBe(true);
    expect(isWeekendPricingWindow(new Date("2026-08-07T23:30:00+03:00"))).toBe(true);
  });

  it("is true all day Saturday and Sunday", () => {
    expect(isWeekendPricingWindow(new Date("2026-08-08T03:00:00+03:00"))).toBe(true);
    expect(isWeekendPricingWindow(new Date("2026-08-09T23:59:00+03:00"))).toBe(true);
  });

  it("is false again once Monday starts (Sunday 24:00 boundary)", () => {
    expect(isWeekendPricingWindow(new Date("2026-08-10T00:00:00+03:00"))).toBe(false);
  });

  it("is false on a plain weekday", () => {
    expect(isWeekendPricingWindow(new Date("2026-08-05T14:00:00+03:00"))).toBe(false);
  });

  it("keeps the same hours in winter (Friday 4 December 2026)", () => {
    expect(isWeekendPricingWindow(new Date("2026-12-04T19:59:00+02:00"))).toBe(false);
    expect(isWeekendPricingWindow(new Date("2026-12-04T20:00:00+02:00"))).toBe(true);
    expect(isWeekendPricingWindow(new Date("2026-12-06T23:59:00+02:00"))).toBe(true);
    expect(isWeekendPricingWindow(new Date("2026-12-07T00:00:00+02:00"))).toBe(false);
  });
});

describe("isNightPricingWindow (v2.3 §21: 22:00 -> 06:00, Romanian time)", () => {
  it("starts at 22:00 and ends at 06:00 in winter", () => {
    expect(isNightPricingWindow(new Date("2026-12-07T21:59:00+02:00"))).toBe(false);
    expect(isNightPricingWindow(new Date("2026-12-07T22:00:00+02:00"))).toBe(true);
    expect(isNightPricingWindow(new Date("2026-12-08T05:59:00+02:00"))).toBe(true);
    expect(isNightPricingWindow(new Date("2026-12-08T06:00:00+02:00"))).toBe(false);
  });

  it("starts at 22:00 and ends at 06:00 in summer", () => {
    expect(isNightPricingWindow(new Date("2026-07-06T21:59:00+03:00"))).toBe(false);
    expect(isNightPricingWindow(new Date("2026-07-06T22:00:00+03:00"))).toBe(true);
    expect(isNightPricingWindow(new Date("2026-07-07T06:00:00+03:00"))).toBe(false);
  });

  it("does not follow the UTC clock", () => {
    // 05:00 UTC is 07:00 in Romania: day. 20:30 UTC is 22:30: night.
    expect(isNightPricingWindow(new Date("2026-12-07T05:00:00Z"))).toBe(false);
    expect(isNightPricingWindow(new Date("2026-12-07T20:30:00Z"))).toBe(true);
  });

  it("ends at 06:00 on the new clock on the days the clocks change", () => {
    // Sunday 28 March 2027, 01:00 UTC: 03:00 -> 04:00.
    expect(isNightPricingWindow(new Date("2027-03-28T02:59:00Z"))).toBe(true);
    expect(isNightPricingWindow(new Date("2027-03-28T03:00:00Z"))).toBe(false);
    // Sunday 25 October 2026, 01:00 UTC: 04:00 -> 03:00.
    expect(isNightPricingWindow(new Date("2026-10-25T03:59:00Z"))).toBe(true);
    expect(isNightPricingWindow(new Date("2026-10-25T04:00:00Z"))).toBe(false);
  });
});

// The pilot rows of supabase/migrations/20261204140001_zone_and_block_pricing.sql.
// pgTAP file 34 asserts the same figures on the SQL side.
const rideZoneConfig: PricingConfig = {
  ...baseConfig,
  priceIncludesVat: true,
  coefWeekend: 1,
  coefUrgent: 1,
  defaultDistanceKm: 8,
  doorToDoorIncluded: true,
  waitFreeMinutes: 5,
  waitPerMinuteRate: 2,
  accompanyInsideFee: 30,
  accompanyInsideIncludedMinutes: 15,
  routeStopFee: 15,
  zones: [
    { key: "city", maxKm: 12, priceDay: 79, priceNight: 99, nextLegPrice: 49 },
    { key: "metro", maxKm: 25, priceDay: 129, priceNight: 159, nextLegPrice: 79 },
  ],
};

const escortBlockConfig: PricingConfig = {
  ...baseConfig,
  priceIncludesVat: true,
  coefWeekend: 1,
  coefUrgent: 1,
  minBillingHours: 0.5,
  degressiveThresholdHours: null,
  blockMinutes: 30,
  blockPriceDay: 99,
  blockPriceNight: 124,
  blockGraceMinutes: 5,
  vehicleBlockPrice: 30,
};

describe("computeQuote — Protect Ride by zone, VAT included", () => {
  const ride = (km: number | undefined, extra: Partial<Parameters<typeof computeQuote>[0]> = {}) =>
    computeQuote({ serviceKey: "protect_ride", agentCount: 1, hours: 0, km, mobility: "protego_vehicle", ...extra }, rideZoneConfig);

  it("charges one price for a mission inside the city, with the VAT inside it", () => {
    const quote = ride(2.3);
    expect(quote.lines).toEqual([
      { label: "protection_mission", amount: 79, zone: "city" },
      { label: "door_to_door_included", amount: 0 },
      { label: "vat_included", amount: 13.71 },
    ]);
    expect(quote.total).toBe(79);
    expect(quote.laborComponent).toBe(65.29);
    expect(quote.pricesIncludeVat).toBe(true);
  });

  it("has a night price", () => {
    expect(ride(2.3, { isNight: true }).total).toBe(99);
  });

  it("picks the zone by the route distance", () => {
    expect(ride(12).total).toBe(79);
    expect(ride(12.1).total).toBe(129);
    expect(ride(25, { isNight: true }).total).toBe(159);
  });

  it("refuses a route beyond the last zone", () => {
    expect(() => ride(25.1)).toThrow(OutsideServiceAreaError);
  });

  it("uses the default distance when none was measured", () => {
    expect(ride(undefined).total).toBe(79);
  });

  it("prices the add-ons at round figures, the same day and night", () => {
    expect(ride(3, { waitMinutes: 5 }).total).toBe(79);
    expect(ride(3, { waitMinutes: 15 }).total).toBe(99);
    expect(ride(3, { accompanyMinutes: 10 }).total).toBe(109);
    expect(ride(3, { accompanyMinutes: 45 }).lines.find((l) => l.label === "accompany_inside")?.amount).toBe(90);
    expect(ride(3, { isNight: true, waitMinutes: 15, accompanyMinutes: 15 }).total).toBe(149);
  });

  it("adds one fixed price for a stop on the way, the same day and night", () => {
    const quote = ride(3, { routeStop: true });
    expect(quote.total).toBe(94);
    expect(quote.lines.find((l) => l.label === "route_stop")?.amount).toBe(15);
    expect(ride(3, { routeStop: true, isNight: true }).total).toBe(114);
    expect(
      computeQuote(
        { serviceKey: "protect_ride", agentCount: 1, hours: 0, km: 3, mobility: "protego_vehicle", routeStop: true },
        { ...rideZoneConfig, routeStopFee: null }
      ).total
    ).toBe(79);
  });

  it("adds the zone's following-leg price for the way back, the same day and night", () => {
    const quote = ride(3, { roundTrip: true });
    expect(quote.total).toBe(128);
    expect(quote.lines.find((l) => l.label === "return_leg")).toMatchObject({ amount: 49, zone: "city" });
    expect(ride(3, { roundTrip: true, isNight: true }).total).toBe(148);
    expect(ride(20, { roundTrip: true }).total).toBe(208);
    expect(ride(3, { roundTrip: true, waitMinutes: 30, routeStop: true }).total).toBe(193);
    expect(ride(3, { roundTrip: false }).total).toBe(79);
  });

  it("prices the way back to another address by the zone of its own length", () => {
    // Another address in the same zone: what the way back cost before.
    expect(ride(3, { roundTrip: true, returnKm: 4 }).total).toBe(128);
    // Farther away: the following leg of the farther zone.
    const far = ride(3, { roundTrip: true, returnKm: 20 });
    expect(far.lines.find((l) => l.label === "return_leg")).toMatchObject({ amount: 79, zone: "metro" });
    expect(far.total).toBe(158);
    // A short way back after a long way out costs the short one.
    expect(ride(20, { roundTrip: true, returnKm: 3 }).total).toBe(178);
    // No way back asked for: its length changes nothing.
    expect(ride(3, { roundTrip: false, returnKm: 20 }).total).toBe(79);
    // Longer than the zones served: refused, like a way out.
    expect(() => ride(3, { roundTrip: true, returnKm: 40 })).toThrow("outside_service_area");
  });

  it("takes the agent's share from the whole mission, add-ons included", () => {
    expect(ride(3, { waitMinutes: 15, accompanyMinutes: 15 }).laborComponent).toBe(106.61);
  });

  it("leaves the price alone at the weekend while the coefficient is 1, and rounds up when it is not", () => {
    expect(ride(3, { isWeekend: true, isUrgent: true }).total).toBe(79);
    const quote = computeQuote(
      { serviceKey: "protect_ride", agentCount: 1, hours: 0, km: 3, mobility: "protego_vehicle", isWeekend: true },
      { ...rideZoneConfig, coefWeekend: 1.15 }
    );
    expect(quote.total).toBe(91);
  });
});

describe("computeQuote — Escort by 30-minute block, VAT included", () => {
  const escort = (hours: number, extra: Partial<Parameters<typeof computeQuote>[0]> = {}) =>
    computeQuote({ serviceKey: "escort", agentCount: 1, hours, mobility: "on_foot", ...extra }, escortBlockConfig);

  it("costs 99 lei for every 30 minutes", () => {
    expect([0.5, 1, 1.5, 2].map((hours) => escort(hours).total)).toEqual([99, 198, 297, 396]);
  });

  it("has an agent line and the VAT inside it, no platform fee line", () => {
    expect(escort(1).lines).toEqual([
      { label: "agent", amount: 198, blocks: 2, block_minutes: 30 },
      { label: "vat_included", amount: 34.36 },
    ]);
    expect(escort(0.5).laborComponent).toBe(81.82);
  });

  it("multiplies by the number of agents and has a night price", () => {
    expect(escort(1, { agentCount: 2 }).total).toBe(396);
    expect(escort(0.5, { isNight: true }).total).toBe(124);
  });

  it("adds the PROTEGO vehicle per block", () => {
    expect(escort(1, { mobility: "protego_vehicle" }).total).toBe(258);
  });

  it("bills at least one block, and gives 5 minutes of grace before the next one", () => {
    expect(escort(0).total).toBe(99);
    expect(escort(34 / 60).total).toBe(99);
    expect(escort(36 / 60).total).toBe(198);
  });
});

describe("computeSegmentQuote — the next leg by zone", () => {
  it("is one price for the leg plus the waiting that was used", () => {
    const quote = computeSegmentQuote({ consumedWaitMinutes: 12, newKm: 3 }, rideZoneConfig);
    expect(quote.lines).toEqual([
      { label: "wait_at_destination", amount: 14 },
      { label: "next_leg", amount: 49, zone: "city" },
      { label: "vat_included", amount: 10.93 },
    ]);
    expect(quote.total).toBe(63);
    expect(quote.laborComponent).toBe(52.07);
  });

  it("follows the zone of the new leg, and refuses one beyond the last zone", () => {
    expect(computeSegmentQuote({ consumedWaitMinutes: 0, newKm: 20 }, rideZoneConfig).total).toBe(79);
    expect(() => computeSegmentQuote({ consumedWaitMinutes: 0, newKm: 40 }, rideZoneConfig)).toThrow(
      OutsideServiceAreaError
    );
  });
});

describe("computeOverageQuote — extending a block-priced service", () => {
  it("sells the extension in the same blocks", () => {
    const quote = computeOverageQuote(0.5, { agentCount: 1 }, escortBlockConfig);
    expect(quote.total).toBe(99);
    expect(quote.laborComponent).toBe(81.82);
    expect(computeOverageQuote(1, { agentCount: 2 }, escortBlockConfig).total).toBe(396);
  });
});

describe("pricing zones", () => {
  it("reads the zones as the database stores them", () => {
    expect(
      parsePricingZones([{ key: "city", max_km: 12, price_day: 79, price_night: 99, next_leg_price: 49 }])
    ).toEqual([{ key: "city", maxKm: 12, priceDay: 79, priceNight: 99, nextLegPrice: 49 }]);
  });

  it("gives null for anything that is not a well-formed list", () => {
    expect(parsePricingZones(null)).toBeNull();
    expect(parsePricingZones([])).toBeNull();
    expect(parsePricingZones([{ key: "city" }])).toBeNull();
  });

  it("picks the nearest zone that covers the distance", () => {
    const zones = rideZoneConfig.zones;
    expect(pricingZoneFor(zones, 0)?.key).toBe("city");
    expect(pricingZoneFor(zones, 12.5)?.key).toBe("metro");
    expect(pricingZoneFor(zones, 26)).toBeNull();
    expect(pricingZoneFor(null, 1)).toBeNull();
  });
});

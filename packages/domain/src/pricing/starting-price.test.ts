import { describe, expect, it } from "vitest";
import { pricingConfigFromRow, startingPrice, type PricingConfigRow } from "./starting-price";

// Rows shaped like the pilot's settings (migrations 20260731100007 and
// 20261204140001). The numbers are test data: the app reads the real
// ones from pricing_config and never keeps a price of its own.
const baseRow: PricingConfigRow = {
  base: 0,
  per_hour_agent: 180,
  per_hour_vehicle: 60,
  per_km: 0,
  coef_night: 1,
  coef_weekend: 1,
  coef_urgent: 1,
  coef_cap: 1.5,
  min_billing_hours: 0,
  degressive_threshold_hours: null,
  degressive_rate: 1,
  platform_fee: 20,
  vat_rate: 0.21,
  free_cancel_minutes: 60,
  minimum_total: null,
  default_distance_km: null,
  door_to_door_included: false,
  wait_free_minutes: 5,
  wait_per_minute_rate: 2,
  accompany_inside_fee: 30,
  accompany_inside_included_minutes: 15,
  accompany_inside_hourly_threshold_minutes: 45,
  agent_minimum_per_mission: null,
  cancellation_fee_pct: 0.3,
  cancellation_fee_minimum: 30,
  agent_share_pct: 0.55,
  vehicle_included_km_per_hour: null,
  vehicle_km_surcharge_rate: null,
  platform_fee_per_hour: null,
  price_includes_vat: false,
  zones: null,
  block_minutes: null,
  block_price_day: null,
  block_price_night: null,
  block_grace_minutes: 0,
  vehicle_block_price: null,
  route_stop_fee: null,
};

const rideRow: PricingConfigRow = {
  ...baseRow,
  price_includes_vat: true,
  // Deliberately not nearest-first: the nearest zone is found by distance.
  zones: [
    { key: "metro", max_km: 25, price_day: 129, price_night: 159, next_leg_price: 79 },
    { key: "city", max_km: 12, price_day: 79, price_night: 99, next_leg_price: 49 },
  ],
  door_to_door_included: true,
  route_stop_fee: 15,
};

const escortRow: PricingConfigRow = {
  ...baseRow,
  price_includes_vat: true,
  min_billing_hours: 0.5,
  block_minutes: 30,
  block_price_day: 99,
  block_price_night: 124,
  block_grace_minutes: 5,
  vehicle_block_price: 30,
};

const hourlyRow: PricingConfigRow = {
  ...baseRow,
  min_billing_hours: 2,
  degressive_threshold_hours: 8,
};

describe("pricingConfigFromRow", () => {
  it("carries every value over unchanged", () => {
    const config = pricingConfigFromRow(escortRow);
    expect(config.blockMinutes).toBe(30);
    expect(config.blockPriceDay).toBe(99);
    expect(config.blockPriceNight).toBe(124);
    expect(config.blockGraceMinutes).toBe(5);
    expect(config.vehicleBlockPrice).toBe(30);
    expect(config.minBillingHours).toBe(0.5);
    expect(config.priceIncludesVat).toBe(true);
    expect(config.vatRate).toBe(0.21);
    expect(config.zones).toBeNull();
  });

  it("reads the zones from their JSON form", () => {
    const config = pricingConfigFromRow(rideRow);
    expect(config.zones).toHaveLength(2);
    expect(config.zones?.find((zone) => zone.key === "city")).toEqual({
      key: "city",
      maxKm: 12,
      priceDay: 79,
      priceNight: 99,
      nextLegPrice: 49,
    });
  });

  it("keeps an empty setting empty instead of turning it into zero", () => {
    const config = pricingConfigFromRow(baseRow);
    expect(config.minimumTotal).toBeNull();
    expect(config.blockMinutes).toBeNull();
    expect(config.routeStopFee).toBeNull();
    expect(config.degressiveThresholdHours).toBeNull();
  });

  it("accepts numbers that arrive as text", () => {
    const row = { ...escortRow, block_price_day: "99.00" as unknown as number, vat_rate: "0.21" as unknown as number };
    const config = pricingConfigFromRow(row);
    expect(config.blockPriceDay).toBe(99);
    expect(config.vatRate).toBe(0.21);
  });
});

describe("startingPrice — Protect Ride", () => {
  const config = pricingConfigFromRow(rideRow);

  it("is the price of the nearest zone, with no time attached", () => {
    expect(startingPrice("protect_ride", config)).toEqual({ amount: 79, minutes: null });
  });

  it("is the night price of the nearest zone while the night tariff applies", () => {
    expect(startingPrice("protect_ride", config, { isNight: true })).toEqual({ amount: 99, minutes: null });
  });

  it("with the agent coming in, the price includes that option's first minutes", () => {
    // "I take out money" on Home: the ride (79) and the agent coming in (30).
    expect(startingPrice("protect_ride", config, { accompanyInside: true })).toEqual({ amount: 109, minutes: null });
    expect(startingPrice("protect_ride", config, { accompanyInside: true, isNight: true })).toEqual({
      amount: 129,
      minutes: null,
    });
  });

  it("follows the settings, not a number of its own", () => {
    const dearer = pricingConfigFromRow({
      ...rideRow,
      zones: [{ key: "city", max_km: 12, price_day: 85, price_night: 110, next_leg_price: 49 }],
    });
    expect(startingPrice("protect_ride", dearer)?.amount).toBe(85);
    expect(startingPrice("protect_ride", dearer, { isNight: true })?.amount).toBe(110);
  });

  it("adds none of the extras", () => {
    // Stop on the way, wait, way back: all priced in the row, none in the starting price.
    expect(startingPrice("protect_ride", config)?.amount).toBe(79);
  });

  it("shows nothing when the row has no zones", () => {
    expect(startingPrice("protect_ride", pricingConfigFromRow({ ...rideRow, zones: null }))).toBeNull();
    expect(startingPrice("protect_ride", pricingConfigFromRow({ ...rideRow, zones: "broken" }))).toBeNull();
  });
});

describe("startingPrice — Escort (sold in blocks)", () => {
  const config = pricingConfigFromRow(escortRow);

  it("is one block for one agent on foot, and says how long that is", () => {
    expect(startingPrice("escort", config)).toEqual({ amount: 99, minutes: 30 });
  });

  it("uses the night block price at night", () => {
    expect(startingPrice("escort", config, { isNight: true })).toEqual({ amount: 124, minutes: 30 });
  });

  it("prices the duration a situation asks for", () => {
    expect(startingPrice("escort", config, { hours: 1 })).toEqual({ amount: 198, minutes: 60 });
    expect(startingPrice("escort", config, { hours: 0.5 })).toEqual({ amount: 99, minutes: 30 });
  });

  it("never goes under the shortest booking the service sells", () => {
    expect(startingPrice("escort", config, { hours: 0.1 })).toEqual({ amount: 99, minutes: 30 });
  });

  it("does not add the vehicle", () => {
    expect(startingPrice("escort", config)?.amount).toBe(99);
  });

  it("shows nothing when the block price is missing", () => {
    expect(startingPrice("escort", pricingConfigFromRow({ ...escortRow, block_price_day: null }))).toBeNull();
  });
});

describe("startingPrice — Hourly (net price, VAT on top)", () => {
  const config = pricingConfigFromRow(hourlyRow);

  it("is the minimum hours for one agent, platform fee and VAT included", () => {
    // (2 h × 180 + 20) × 1.21
    expect(startingPrice("hourly", config)).toEqual({ amount: 459.8, minutes: 120 });
  });

  it("applies the night coefficient from the settings", () => {
    const night = pricingConfigFromRow({ ...hourlyRow, coef_night: 1.25 });
    // (2 h × 180 × 1.25 + 20) × 1.21
    expect(startingPrice("hourly", night, { isNight: true })?.amount).toBe(568.7);
    expect(startingPrice("hourly", night)?.amount).toBe(459.8);
  });

  it("shows nothing for a service with no minimum time and no time asked", () => {
    expect(startingPrice("hourly", pricingConfigFromRow({ ...hourlyRow, min_billing_hours: 0 }))).toBeNull();
  });
});

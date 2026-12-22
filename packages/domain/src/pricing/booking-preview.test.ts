import { describe, expect, it } from "vitest";
import { bookingPreview } from "./booking-preview";
import { pricingConfigFromRow, type PricingConfigRow } from "./starting-price";

// Rows shaped like the pilot's settings. The numbers are test data: the
// app reads the real ones from pricing_config.
const baseRow: PricingConfigRow = {
  base: 0,
  per_hour_agent: 180,
  per_hour_vehicle: 60,
  per_km: 0,
  coef_night: 1.25,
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
  default_distance_km: 8,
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

const ride = pricingConfigFromRow({
  ...baseRow,
  price_includes_vat: true,
  zones: [
    { key: "city", max_km: 12, price_day: 79, price_night: 99, next_leg_price: 49 },
    { key: "metro", max_km: 25, price_day: 129, price_night: 159, next_leg_price: 79 },
  ],
  door_to_door_included: true,
  route_stop_fee: 15,
});

const escort = pricingConfigFromRow({
  ...baseRow,
  price_includes_vat: true,
  min_billing_hours: 0.5,
  block_minutes: 30,
  block_price_day: 99,
  block_price_night: 124,
  block_grace_minutes: 5,
  vehicle_block_price: 30,
});

const hourly = pricingConfigFromRow({ ...baseRow, min_billing_hours: 2 });

// Romanian time is UTC+2 in December. A Tuesday.
const NOON = new Date("2026-12-15T10:00:00Z"); // 12:00 in Oradea
const LATE = new Date("2026-12-15T21:30:00Z"); // 23:30 in Oradea
const at = (iso: string) => new Date(iso);

const rideNow = { serviceKey: "protect_ride", agentCount: 1, hours: 0, mobility: "protego_vehicle", scheduledAt: null } as const;

describe("bookingPreview — Protect Ride", () => {
  it("says the zone's price once the route is measured", () => {
    const preview = bookingPreview({ ...rideNow, km: 6.4, now: NOON }, ride);
    expect(preview?.total).toBe(79);
    expect(preview?.hold).toBe(79);
    expect(preview?.isNight).toBe(false);
    expect(bookingPreview({ ...rideNow, km: 18, now: NOON }, ride)?.total).toBe(129);
  });

  it("uses the night price for a booking made at night", () => {
    const preview = bookingPreview({ ...rideNow, km: 6.4, now: LATE }, ride);
    expect(preview?.total).toBe(99);
    expect(preview?.isNight).toBe(true);
  });

  it("goes by the scheduled start, not by the moment of booking", () => {
    // Booked at noon for 23:00: night. Booked at night for 10:00 tomorrow: day.
    const forTonight = bookingPreview({ ...rideNow, km: 6.4, now: NOON, scheduledAt: at("2026-12-15T21:00:00Z") }, ride);
    expect(forTonight?.total).toBe(99);
    expect(forTonight?.isNight).toBe(true);
    const forTomorrow = bookingPreview({ ...rideNow, km: 6.4, now: LATE, scheduledAt: at("2026-12-16T08:00:00Z") }, ride);
    expect(forTomorrow?.total).toBe(79);
    expect(forTomorrow?.isNight).toBe(false);
  });

  it("adds each option at its own price", () => {
    const preview = bookingPreview(
      { ...rideNow, km: 6.4, now: NOON, roundTrip: true, waitMinutes: 10, accompanyMinutes: 20, routeStop: true },
      ride
    );
    // 79 + way back 49 + wait (10 − 5) × 2 + inside 30 + (20 − 15) × 2 + stop 15
    expect(preview?.total).toBe(193);
    expect(preview?.hold).toBe(193);
    expect(preview?.quote.lines.map((line) => line.label)).toEqual([
      "protection_mission",
      "door_to_door_included",
      "wait_at_destination",
      "accompany_inside",
      "route_stop",
      "return_leg",
      "vat_included",
    ]);
  });

  it("shows nothing until the route is measured, and nothing outside the zones", () => {
    // The row has a default distance; a preview never prices from it.
    expect(bookingPreview({ ...rideNow, now: NOON }, ride)).toBeNull();
    expect(bookingPreview({ ...rideNow, km: null, now: NOON }, ride)).toBeNull();
    expect(bookingPreview({ ...rideNow, km: 0, now: NOON }, ride)).toBeNull();
    expect(bookingPreview({ ...rideNow, km: Number.NaN, now: NOON }, ride)).toBeNull();
    expect(bookingPreview({ ...rideNow, km: 30, now: NOON }, ride)).toBeNull();
  });

  it("never holds a reserve interval for a ride", () => {
    expect(bookingPreview({ ...rideNow, km: 6.4, now: NOON, holdExtraHours: 0.5 }, ride)?.hold).toBe(79);
  });
});

describe("bookingPreview — services sold by time", () => {
  it("holds the offer plus one interval in reserve", () => {
    const preview = bookingPreview(
      { serviceKey: "escort", agentCount: 1, hours: 0.5, mobility: "on_foot", scheduledAt: null, now: NOON, holdExtraHours: 0.5 },
      escort
    );
    expect(preview?.total).toBe(99);
    expect(preview?.hold).toBe(198);
  });

  it("holds the reserve at the price of time added during the mission", () => {
    // Founder decision 2026-12-22: time past the booking costs 15% more.
    const escortHour = { serviceKey: "escort", agentCount: 1, hours: 1, mobility: "on_foot", scheduledAt: null, now: NOON } as const;
    const withCoef = bookingPreview({ ...escortHour, holdExtraHours: 0.5, extensionCoef: 1.15 }, escort);
    // The offer does not change; the block in reserve is 99 + 15%.
    expect(withCoef?.total).toBe(198);
    expect(withCoef?.hold).toBe(311.85);
    // With the vehicle and two agents: one more block of 228, 15% dearer.
    const team = bookingPreview(
      { ...escortHour, agentCount: 2, mobility: "protego_vehicle", holdExtraHours: 0.5, extensionCoef: 1.15 },
      escort
    );
    expect(team?.total).toBe(456);
    expect(team?.hold).toBe(718.2);
    // Sold by the hour, VAT on top: 217.80 for the hour in reserve, plus 32.67.
    const hours = bookingPreview(
      { serviceKey: "hourly", agentCount: 1, hours: 2, mobility: "on_foot", scheduledAt: null, now: NOON, holdExtraHours: 1, extensionCoef: 1.15 },
      hourly
    );
    expect(hours?.total).toBe(459.8);
    expect(hours?.hold).toBe(710.27);
  });

  it("leaves the reserve as it was when added time costs the same", () => {
    const booking = { serviceKey: "escort", agentCount: 1, hours: 1, mobility: "on_foot", scheduledAt: null, now: NOON, holdExtraHours: 0.5 } as const;
    expect(bookingPreview({ ...booking, extensionCoef: 1 }, escort)?.hold).toBe(297);
    expect(bookingPreview(booking, escort)?.hold).toBe(297);
    // A coefficient under 1 is not a discount: it is ignored.
    expect(bookingPreview({ ...booking, extensionCoef: 0.8 }, escort)?.hold).toBe(297);
    // No reserve, nothing to surcharge.
    expect(bookingPreview({ ...booking, holdExtraHours: 0, extensionCoef: 1.15 }, escort)?.hold).toBe(198);
  });

  it("counts every agent and the PROTEGO vehicle, in the reserve too", () => {
    const preview = bookingPreview(
      { serviceKey: "escort", agentCount: 2, hours: 1, mobility: "protego_vehicle", scheduledAt: null, now: NOON, holdExtraHours: 0.5 },
      escort
    );
    // 2 agents × 2 blocks × 99 + 2 blocks × 30; the hold has 3 blocks.
    expect(preview?.total).toBe(456);
    expect(preview?.hold).toBe(684);
  });

  it("prices the hourly service by the hour, with night on top", () => {
    const day = bookingPreview(
      { serviceKey: "hourly", agentCount: 1, hours: 2, mobility: "on_foot", scheduledAt: null, now: NOON, holdExtraHours: 1 },
      hourly
    );
    // (2 × 180 + 20) × 1.21, then one hour more for the hold.
    expect(day?.total).toBe(459.8);
    expect(day?.hold).toBe(677.6);
    const night = bookingPreview(
      { serviceKey: "hourly", agentCount: 1, hours: 2, mobility: "on_foot", scheduledAt: null, now: LATE },
      hourly
    );
    // (2 × 180 × 1.25 + 20) × 1.21
    expect(night?.total).toBe(568.7);
    expect(night?.hold).toBe(568.7);
    expect(night?.isNight).toBe(true);
  });

  it("treats a start scheduled within half an hour as urgent, like the server", () => {
    const urgentRow = pricingConfigFromRow({ ...baseRow, min_billing_hours: 2, coef_urgent: 1.2 });
    const booking = { serviceKey: "hourly", agentCount: 1, hours: 2, mobility: "on_foot", now: NOON } as const;
    // (2 × 180 × 1.2 + 20) × 1.21
    expect(bookingPreview({ ...booking, scheduledAt: at("2026-12-15T10:20:00Z") }, urgentRow)?.total).toBe(546.92);
    expect(bookingPreview({ ...booking, scheduledAt: at("2026-12-15T10:30:00Z") }, urgentRow)?.total).toBe(546.92);
    // Later than that, and "now" itself, are not urgent.
    expect(bookingPreview({ ...booking, scheduledAt: at("2026-12-15T12:00:00Z") }, urgentRow)?.total).toBe(459.8);
    expect(bookingPreview({ ...booking, scheduledAt: null }, urgentRow)?.total).toBe(459.8);
  });

  it("shows nothing when the row cannot price the booking", () => {
    const broken = pricingConfigFromRow({ ...baseRow, price_includes_vat: true, block_minutes: 30 });
    expect(
      bookingPreview(
        { serviceKey: "escort", agentCount: 1, hours: 0.5, mobility: "on_foot", scheduledAt: null, now: NOON },
        broken
      )
    ).toBeNull();
  });
});

// The settings of Agent dedicat on the test server on 2026-12-17, and
// what public.compute_quote() answered there for each case (read with
// a SELECT, nothing written). The preview has to agree to the ban:
// the review screen's button says this amount, and the card form opens
// by itself only when the server holds exactly the same.
describe("bookingPreview — the same amounts as the server, to the ban", () => {
  const dedicated = pricingConfigFromRow({
    ...baseRow,
    per_hour_agent: 130,
    per_hour_vehicle: 50,
    coef_night: 1.25,
    min_billing_hours: 2,
    degressive_threshold_hours: 8,
    degressive_rate: 0.85,
    platform_fee: 20,
    platform_fee_per_hour: 5,
  });
  const total = (hours: number, over: { agents?: number; night?: boolean; vehicle?: boolean } = {}) =>
    bookingPreview(
      {
        serviceKey: "hourly",
        agentCount: over.agents ?? 1,
        hours,
        mobility: over.vehicle ? "protego_vehicle" : "on_foot",
        scheduledAt: null,
        now: over.night ? LATE : NOON,
      },
      dedicated
    )?.total;

  it("agrees where the VAT falls on a whole ban", () => {
    expect(total(2)).toBe(338.8);
    expect(total(3)).toBe(496.1);
    expect(total(10)).toBe(1586.31);
    expect(total(2, { agents: 2 })).toBe(653.4);
    expect(total(2, { vehicle: true })).toBe(459.8);
    expect(total(2, { night: true })).toBe(417.45);
  });

  it("agrees where the VAT falls on exactly half a ban", () => {
    // 507.50 × 0.21 = 106.575, 837.50 × 0.21 = 175.875, 1172.50 × 0.21 = 246.225
    expect(total(3, { night: true })).toBe(614.08);
    expect(total(5, { night: true })).toBe(1013.38);
    expect(total(7, { night: true })).toBe(1418.73);
    // 657.50 × 0.21 = 138.075 and 1195.50 × 0.21 = 251.055: these two
    // came out one ban short before the rounding was made exact.
    expect(total(3, { night: true, vehicle: true })).toBe(795.58);
    expect(total(9)).toBe(1446.56);
  });

  it("holds the reserve hour at the server's figure too", () => {
    const preview = bookingPreview(
      { serviceKey: "hourly", agentCount: 1, hours: 2, mobility: "on_foot", scheduledAt: null, now: LATE, holdExtraHours: 1 },
      dedicated
    );
    expect(preview?.total).toBe(417.45);
    expect(preview?.hold).toBe(614.08);
  });
});

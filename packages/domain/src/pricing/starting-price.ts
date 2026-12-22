import { computeQuote, parsePricingZones } from "./engine";
import type { PricingConfig, ServiceKey } from "./types";

/**
 * One row of `pricing_config` as the database returns it (snake_case).
 * Only the columns the price engine reads; `zones` is the JSON column.
 */
export interface PricingConfigRow {
  base: number;
  per_hour_agent: number;
  per_hour_vehicle: number;
  per_km: number;
  coef_night: number;
  coef_weekend: number;
  coef_urgent: number;
  coef_cap: number;
  min_billing_hours: number;
  degressive_threshold_hours: number | null;
  degressive_rate: number;
  platform_fee: number;
  vat_rate: number;
  free_cancel_minutes: number;
  minimum_total: number | null;
  default_distance_km: number | null;
  door_to_door_included: boolean;
  wait_free_minutes: number;
  wait_per_minute_rate: number | null;
  accompany_inside_fee: number | null;
  accompany_inside_included_minutes: number;
  accompany_inside_hourly_threshold_minutes: number;
  agent_minimum_per_mission: number | null;
  cancellation_fee_pct: number;
  cancellation_fee_minimum: number;
  agent_share_pct: number;
  vehicle_included_km_per_hour: number | null;
  vehicle_km_surcharge_rate: number | null;
  platform_fee_per_hour: number | null;
  price_includes_vat: boolean;
  zones: unknown;
  block_minutes: number | null;
  block_price_day: number | null;
  block_price_night: number | null;
  block_grace_minutes: number;
  vehicle_block_price: number | null;
  route_stop_fee: number | null;
}

function numberOrNull(value: number | null): number | null {
  return value === null || value === undefined ? null : Number(value);
}

/** A `pricing_config` row → the shape the price engine takes. Changes no value. */
export function pricingConfigFromRow(row: PricingConfigRow): PricingConfig {
  return {
    base: Number(row.base),
    perHourAgent: Number(row.per_hour_agent),
    perHourVehicle: Number(row.per_hour_vehicle),
    perKm: Number(row.per_km),
    coefNight: Number(row.coef_night),
    coefWeekend: Number(row.coef_weekend),
    coefUrgent: Number(row.coef_urgent),
    coefCap: Number(row.coef_cap),
    minBillingHours: Number(row.min_billing_hours),
    degressiveThresholdHours: numberOrNull(row.degressive_threshold_hours),
    degressiveRate: Number(row.degressive_rate),
    platformFee: Number(row.platform_fee),
    vatRate: Number(row.vat_rate),
    freeCancelMinutes: Number(row.free_cancel_minutes),
    minimumTotal: numberOrNull(row.minimum_total),
    defaultDistanceKm: numberOrNull(row.default_distance_km),
    doorToDoorIncluded: Boolean(row.door_to_door_included),
    waitFreeMinutes: Number(row.wait_free_minutes),
    waitPerMinuteRate: numberOrNull(row.wait_per_minute_rate),
    accompanyInsideFee: numberOrNull(row.accompany_inside_fee),
    accompanyInsideIncludedMinutes: Number(row.accompany_inside_included_minutes),
    accompanyInsideHourlyThresholdMinutes: Number(row.accompany_inside_hourly_threshold_minutes),
    agentMinimumPerMission: numberOrNull(row.agent_minimum_per_mission),
    cancellationFeePct: Number(row.cancellation_fee_pct),
    cancellationFeeMinimum: Number(row.cancellation_fee_minimum),
    agentSharePct: Number(row.agent_share_pct),
    vehicleIncludedKmPerHour: numberOrNull(row.vehicle_included_km_per_hour),
    vehicleKmSurchargeRate: numberOrNull(row.vehicle_km_surcharge_rate),
    platformFeePerHour: numberOrNull(row.platform_fee_per_hour),
    priceIncludesVat: Boolean(row.price_includes_vat),
    zones: parsePricingZones(row.zones),
    blockMinutes: numberOrNull(row.block_minutes),
    blockPriceDay: numberOrNull(row.block_price_day),
    blockPriceNight: numberOrNull(row.block_price_night),
    blockGraceMinutes: Number(row.block_grace_minutes),
    vehicleBlockPrice: numberOrNull(row.vehicle_block_price),
    routeStopFee: numberOrNull(row.route_stop_fee),
  };
}

/**
 * The lowest price a booking of a service can come to right now, as
 * Home shows it on a card: "de la 79 lei", "99 lei la 30 de minute".
 */
export interface StartingPrice {
  /** Lei, VAT included: what the client would see as the total. */
  amount: number;
  /**
   * The time this amount pays for, where the service is sold by time
   * (Escort, Hourly). Null where it is not (Protect Ride: the price of
   * the nearest zone, so longer routes cost more).
   */
  minutes: number | null;
}

export interface StartingPriceMoment {
  /** The night tariff applies now (isNightPricingWindow). */
  isNight?: boolean;
  /** The weekend window applies now (isWeekendPricingWindow). */
  isWeekend?: boolean;
  /** Hours asked for; left out, the shortest booking the service sells. */
  hours?: number;
  /** Protect Ride opened with "the agent comes in with you" on: its included minutes are in the price. */
  accompanyInside?: boolean;
}

/**
 * Works the starting price out of the configured row with the same
 * engine that mirrors the server's compute_quote(), for the smallest
 * booking there is: one agent, no vehicle added, no extras; for Protect
 * Ride, the nearest zone. It is a preview and nothing more: the amount
 * a client pays is always the server's quote. Null where the row cannot
 * price a booking (nothing is shown rather than a guess).
 */
export function startingPrice(
  serviceKey: ServiceKey,
  config: PricingConfig,
  moment: StartingPriceMoment = {}
): StartingPrice | null {
  const when = { isNight: moment.isNight ?? false, isWeekend: moment.isWeekend ?? false };
  try {
    if (serviceKey === "protect_ride") {
      // Zone pricing: the nearest zone. Older net pricing: the base fare
      // with the configured default distance, if there is one.
      const nearest = config.priceIncludesVat
        ? [...(config.zones ?? [])].sort((a, b) => a.maxKm - b.maxKm)[0]
        : undefined;
      if (config.priceIncludesVat && !nearest) return null;
      const quote = computeQuote(
        {
          serviceKey,
          agentCount: 1,
          hours: 0,
          km: nearest?.maxKm,
          mobility: "protego_vehicle",
          accompanyMinutes: moment.accompanyInside ? Math.max(config.accompanyInsideIncludedMinutes, 1) : undefined,
          ...when,
        },
        config
      );
      return usable(quote.total) ? { amount: quote.total, minutes: null } : null;
    }

    const hours = Math.max(moment.hours ?? 0, config.minBillingHours);
    if (!(hours > 0)) return null;
    const quote = computeQuote({ serviceKey, agentCount: 1, hours, mobility: "on_foot", ...when }, config);
    if (!usable(quote.total)) return null;

    // Sold in blocks: the time is the blocks billed, which can be more
    // than what was asked for. Sold by the hour: the hours themselves.
    const agentLine = quote.lines.find((line) => line.label === "agent");
    const minutes =
      agentLine?.blocks !== undefined && agentLine.block_minutes !== undefined
        ? agentLine.blocks * agentLine.block_minutes
        : Math.round(hours * 60);
    return { amount: quote.total, minutes };
  } catch {
    return null;
  }
}

function usable(amount: number): boolean {
  return Number.isFinite(amount) && amount > 0;
}

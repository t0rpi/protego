import type { PricingConfig, Quote, QuoteInput, QuoteLine } from "./types";

/**
 * Client-side preview mirror of the authoritative SQL engine
 * (public.compute_quote() in supabase/migrations/
 * 20260731130002_compute_quote_v2_3.sql). This is for showing a
 * live-updating quote as the booking form is filled in — the number
 * that actually gets stored and gates quoted->confirmed always comes
 * from the SQL function, never from this one, so a client can't tamper
 * with a price by editing the app. Keep the two formulas in sync; the
 * pgTAP suite gives the SQL side the same scrutiny these tests give
 * this one.
 *
 * v2.3 (PROTEGO_MASTERPROMPT_v2.3.md §16-23): Protect Ride is a flat +
 * per-km fare with the vehicle bundled in (no hourly agent rate at
 * all); Escort/Hourly stay hourly-agent-rate services with an optional
 * separate vehicle line. `laborComponent` is what v2.3 §23 calls
 * "componenta de manoperă" — the base for the agent's 55% share,
 * excluding vehicle cost and the platform fee.
 */

function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

/**
 * The hours in the price list (v2.3 §21) are Romanian hours. The server
 * reads them on Romanian time whatever its own clock is set to
 * (public.pricing_local_time(), supabase/migrations/
 * 20261204100001_pricing_local_time.sql); a preview computed here must
 * agree with it, so it does the same instead of trusting the device's
 * time zone.
 */
const PRICING_TIME_ZONE = "Europe/Bucharest";

const ISO_DAY: Record<string, number> = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 };

let pricingClock: Intl.DateTimeFormat | null | undefined;

/** Romanian wall-clock weekday (1 = Monday … 7 = Sunday) and hour (0–23) at an instant. */
function pricingLocalTime(date: Date): { isoDay: number; hour: number } {
  if (pricingClock === undefined) {
    try {
      pricingClock = new Intl.DateTimeFormat("en-GB", {
        timeZone: PRICING_TIME_ZONE,
        weekday: "short",
        hour: "2-digit",
        hourCycle: "h23",
      });
    } catch {
      pricingClock = null;
    }
  }

  if (pricingClock) {
    const parts = pricingClock.formatToParts(date);
    const isoDay = ISO_DAY[parts.find((part) => part.type === "weekday")?.value ?? ""];
    const hour = Number(parts.find((part) => part.type === "hour")?.value);
    if (isoDay !== undefined && Number.isInteger(hour)) {
      return { isoDay, hour: hour % 24 };
    }
  }

  // A runtime without time-zone data: fall back to the device's own
  // clock, which is Romanian time for a client in Romania. These
  // functions only feed previews; the amount charged is always the
  // server's.
  return { isoDay: date.getDay() === 0 ? 7 : date.getDay(), hour: date.getHours() };
}

/**
 * v2.3 §21: the night coefficient window is 22:00–06:00, Romanian time
 * — mirrors public.is_night_pricing_window().
 */
export function isNightPricingWindow(date: Date): boolean {
  const { hour } = pricingLocalTime(date);
  return hour >= 22 || hour < 6;
}

/**
 * v2.3 §21: the weekend coefficient window is Friday 20:00 through
 * Sunday 24:00, Romanian time — mirrors
 * public.is_weekend_pricing_window(), added after the SQL side shipped
 * with a Sat/Sun-only bug in M5.
 */
export function isWeekendPricingWindow(date: Date): boolean {
  const { isoDay, hour } = pricingLocalTime(date);
  if (isoDay === 6 || isoDay === 7) return true;
  return isoDay === 5 && hour >= 20;
}

function combinedCoefficient(
  config: Pick<PricingConfig, "coefNight" | "coefWeekend" | "coefUrgent" | "coefCap">,
  input: Pick<QuoteInput, "isNight" | "isWeekend" | "isUrgent">
): number {
  const raw =
    1 *
    (input.isNight ? config.coefNight : 1) *
    (input.isWeekend ? config.coefWeekend : 1) *
    (input.isUrgent ? config.coefUrgent : 1);
  return Math.min(raw, config.coefCap);
}

export function computeQuote(input: QuoteInput, config: PricingConfig): Quote {
  const lines: QuoteLine[] = [];
  const coef = combinedCoefficient(config, input);
  let laborComponent: number;
  let vehicleCost = 0;

  if (input.serviceKey === "protect_ride") {
    const baseCost = round2(config.base * coef);
    lines.push({ label: "base", amount: baseCost });

    let distanceCost = 0;
    if (input.km) {
      distanceCost = round2(input.km * config.perKm * coef);
      lines.push({ label: "distance", amount: distanceCost });
    } else if (config.defaultDistanceKm !== null) {
      // Client left km blank — fall back to the disclosed placeholder
      // estimate (see PricingConfig.defaultDistanceKm) rather than
      // charging base-fare-only.
      distanceCost = round2(config.defaultDistanceKm * config.perKm * coef);
      lines.push({ label: "distance_estimated", amount: distanceCost });
    }

    // Last-mile add-ons (2026-08-03 founder decision).
    let waitCost = 0;
    let accompanyCost = 0;

    if (config.doorToDoorIncluded) {
      lines.push({ label: "door_to_door_included", amount: 0 });
    }

    if (input.waitMinutes && input.waitMinutes > 0) {
      const billableMinutes = Math.max(0, input.waitMinutes - config.waitFreeMinutes);
      waitCost = round2(billableMinutes * (config.waitPerMinuteRate ?? 0));
      lines.push({ label: "wait_at_destination", amount: waitCost });
    }

    if (input.accompanyMinutes && input.accompanyMinutes > 0) {
      // 2026-08-04: flat fee covers the first accompanyInsideIncludedMinutes,
      // then overage reuses waitPerMinuteRate (same rate as
      // wait_at_destination — founder decision, no separate rate).
      // accompanyInsideHourlyThresholdMinutes is a client-facing
      // suggestion only and does not affect this computation.
      const extraMinutes = Math.max(0, input.accompanyMinutes - config.accompanyInsideIncludedMinutes);
      accompanyCost = round2((config.accompanyInsideFee ?? 0) + extraMinutes * (config.waitPerMinuteRate ?? 0));
      lines.push({ label: "accompany_inside", amount: accompanyCost });
    }

    laborComponent = baseCost + distanceCost + waitCost + accompanyCost;

    if (config.minimumTotal !== null && laborComponent < config.minimumTotal) {
      const adjustment = round2(config.minimumTotal - laborComponent);
      lines.push({ label: "minimum_adjustment", amount: adjustment });
      laborComponent = config.minimumTotal;
    }
  } else {
    const hours = Math.max(input.hours, config.minBillingHours);
    const threshold = config.degressiveThresholdHours ?? hours;
    const normalHours = Math.min(hours, threshold);
    const discountedHours = Math.max(0, hours - threshold);

    laborComponent = round2(
      input.agentCount * config.perHourAgent * coef * (normalHours + discountedHours * config.degressiveRate)
    );
    lines.push({ label: "agent", amount: laborComponent });

    if (input.mobility === "protego_vehicle") {
      vehicleCost = round2(hours * config.perHourVehicle);
      lines.push({ label: "vehicle", amount: vehicleCost });

      // 2026-08-04: km allowance + surcharge, own line, only when it
      // actually applies.
      if (config.vehicleIncludedKmPerHour !== null && config.vehicleKmSurchargeRate !== null && input.km) {
        const includedKm = config.vehicleIncludedKmPerHour * hours;
        if (input.km > includedKm) {
          const kmSurcharge = round2((input.km - includedKm) * config.vehicleKmSurchargeRate);
          vehicleCost = round2(vehicleCost + kmSurcharge);
          lines.push({ label: "vehicle_km_surcharge", amount: kmSurcharge });
        }
      }
    } else if (input.mobility === "client_vehicle") {
      lines.push({ label: "client_vehicle", amount: 0 });
    }
  }

  // 2026-08-04: Escort/Hourly platform fee scales past ~4h instead of
  // staying flat (5*4=20, matches the flat floor exactly up to there);
  // Protect Ride has no hours dimension and stays flat.
  const platformFee =
    input.serviceKey === "protect_ride"
      ? config.platformFee
      : Math.max(config.platformFee, (config.platformFeePerHour ?? 0) * Math.max(input.hours, config.minBillingHours));
  lines.push({ label: "platform_fee", amount: platformFee });

  const subtotal = laborComponent + vehicleCost + platformFee;
  const vat = round2(subtotal * config.vatRate);
  lines.push({ label: "vat", amount: vat });

  const total = round2(subtotal + vat);

  return { lines, total, currency: "RON", laborComponent };
}

/**
 * Chained rides (2026-08-04 founder decision) — the incremental cost of
 * "Continua spre alta adresa": billable wait minutes consumed beyond the
 * free allowance, plus the new leg's distance. Deliberately NO base fare
 * (v2.3 §16's base fare covers the whole mission, not per leg) and NO
 * platform fee (already charged once on the original mission) — mirrors
 * public.compute_segment_quote() (supabase/migrations/
 * 20260804120002_mission_segments.sql) line for line. Protect Ride only.
 */
export interface SegmentQuoteInput {
  consumedWaitMinutes: number;
  newKm: number;
  isNight?: boolean;
  isWeekend?: boolean;
  isUrgent?: boolean;
}

export function computeSegmentQuote(
  input: SegmentQuoteInput,
  config: Pick<
    PricingConfig,
    "waitFreeMinutes" | "waitPerMinuteRate" | "perKm" | "coefNight" | "coefWeekend" | "coefUrgent" | "coefCap" | "vatRate"
  >
): Quote {
  const coef = combinedCoefficient(config, input);

  const billableMinutes = Math.max(0, input.consumedWaitMinutes - config.waitFreeMinutes);
  const waitCost = round2(billableMinutes * (config.waitPerMinuteRate ?? 0));
  const distanceCost = round2(input.newKm * config.perKm * coef);

  const subtotal = waitCost + distanceCost;
  const vat = round2(subtotal * config.vatRate);
  const total = round2(subtotal + vat);

  return {
    lines: [
      { label: "wait_at_destination", amount: waitCost },
      { label: "distance", amount: distanceCost },
      { label: "vat", amount: vat },
    ],
    total,
    currency: "RON",
    laborComponent: subtotal,
  };
}

/**
 * Overage (prelungire) — business-rules.md §4: proposed automatically
 * but applied only after explicit client confirmation, never silently.
 * Only the incremental agent time + VAT is billed; the platform fee and
 * vehicle line are one-time charges from the original quote, not
 * repeated per extension. Does not apply to Protect Ride (distance-
 * based, not hourly).
 */
export function computeOverageQuote(
  extraHours: number,
  input: Pick<QuoteInput, "agentCount" | "isNight" | "isWeekend" | "isUrgent">,
  config: PricingConfig
): Quote {
  const coef = combinedCoefficient(config, input);

  const agentCost = round2(input.agentCount * config.perHourAgent * coef * extraHours);
  const vat = round2(agentCost * config.vatRate);
  const total = round2(agentCost + vat);

  return {
    lines: [
      { label: "overage", amount: agentCost },
      { label: "vat", amount: vat },
    ],
    total,
    currency: "RON",
    laborComponent: agentCost,
  };
}

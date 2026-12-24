import { computeQuote, isNightPricingWindow, isWeekendPricingWindow, round2 } from "./engine";
import type { Mobility, PricingConfig, Quote, ServiceKey } from "./types";

/**
 * What the booking knows before the server has priced it. The same
 * things public.create_quote_for_mission() reads off the mission.
 */
export interface BookingPreviewInput {
  serviceKey: ServiceKey;
  agentCount: number;
  /** Hours asked for; 0 for Protect Ride. */
  hours: number;
  /** Protect Ride: the measured route. Escort/Hourly with the PROTEGO vehicle: the estimate, if given. */
  km?: number | null;
  mobility: Mobility;
  /** When the mission starts; null means "now". */
  scheduledAt: Date | null;
  /** The moment the preview is made. */
  now: Date;
  waitMinutes?: number;
  accompanyMinutes?: number;
  routeStop?: boolean;
  roundTrip?: boolean;
  /** The length of the way back to another address; empty for the way back to the pickup place. */
  returnKm?: number | null;
  /** pricing_config.hold_extra_hours: the reserve interval held on the card for services sold by time. */
  holdExtraHours?: number;
  /**
   * pricing_config.coef_extension: what time past the booking is
   * multiplied by (1 = the same price as booked time). The reserve is
   * time past the booking, so it is held at that price.
   */
  extensionCoef?: number;
}

export interface BookingPreview {
  /** Lei, VAT included: what the offer will say. */
  total: number;
  /** What will be held on the card: the total, plus the reserve interval where there is one. */
  hold: number;
  /** The night tariff applies at the start. */
  isNight: boolean;
  /** The lines of the offer, as the engine wrote them. */
  quote: Quote;
}

/** A scheduled start this close counts as urgent on the server. */
const URGENT_WINDOW_MINUTES = 30;

/**
 * The price of a booking as the client will find it on the offer, worked
 * out on the device so that it can be said early ("79 lei · în Oradea")
 * — mirrors public.create_quote_for_mission(): the moment that decides
 * night and weekend is the scheduled start, or now; a start scheduled
 * within half an hour is urgent; the hold adds the reserve interval for
 * services sold by time, at the price of time added during the mission
 * (public.mission_time_quote()).
 *
 * It is a preview and nothing more. The amount held and charged is
 * always the server's quote. Null wherever there is nothing honest to
 * show: a Protect Ride whose route is not measured yet or lies outside
 * the zones served, a row that cannot price the booking.
 */
export function bookingPreview(input: BookingPreviewInput, config: PricingConfig): BookingPreview | null {
  const km = typeof input.km === "number" && Number.isFinite(input.km) && input.km > 0 ? input.km : undefined;
  // No guess from a default distance: a ride is priced by its zone, and
  // the zone is only known once the route is.
  if (input.serviceKey === "protect_ride" && km === undefined) return null;

  const start = input.scheduledAt ?? input.now;
  const isNight = isNightPricingWindow(start);
  const isWeekend = isWeekendPricingWindow(start);
  const isUrgent =
    input.scheduledAt !== null &&
    input.scheduledAt.getTime() <= input.now.getTime() + URGENT_WINDOW_MINUTES * 60 * 1000;

  try {
    const base = {
      serviceKey: input.serviceKey,
      agentCount: input.agentCount,
      km,
      mobility: input.mobility,
      isNight,
      isWeekend,
      isUrgent,
    };
    const quote = computeQuote(
      {
        ...base,
        hours: input.hours,
        waitMinutes: input.waitMinutes,
        accompanyMinutes: input.accompanyMinutes,
        routeStop: input.routeStop,
        roundTrip: input.roundTrip,
        returnKm: input.returnKm,
      },
      config
    );
    if (!usable(quote.total)) return null;

    let hold = quote.total;
    const extraHours = input.holdExtraHours ?? 0;
    if (extraHours > 0 && input.serviceKey !== "protect_ride") {
      // As on the server: the same booking, one interval longer, with
      // no add-ons; never less than the offer itself.
      const longer = computeQuote({ ...base, hours: input.hours + extraHours }, config);
      if (usable(longer.total)) {
        // The interval past the booking costs more by the coefficient,
        // to the cent, as the server works it out.
        const coef = input.extensionCoef ?? 1;
        const booked = computeQuote({ ...base, hours: input.hours }, config);
        const added = Math.max(longer.total - booked.total, 0);
        const surcharge = coef > 1 && usable(booked.total) ? round2(added * (coef - 1)) : 0;
        hold = Math.max(round2(longer.total + surcharge), quote.total);
      }
    }

    return { total: quote.total, hold, isNight, quote };
  } catch {
    return null;
  }
}

function usable(amount: number): boolean {
  return Number.isFinite(amount) && amount > 0;
}

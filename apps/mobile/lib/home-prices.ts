import {
  BOOKING_SITUATIONS,
  BOOKING_SITUATIONS_FOR_OTHER,
  isNightPricingWindow,
  isWeekendPricingWindow,
  pricingConfigFromRow,
  startingPrice,
  type BookingSituationKey,
  type PricingConfig,
  type ServiceKey,
  type StartingPrice,
} from "@protego/domain";
import { supabase } from "./supabase";

/** The three services Home sells, by their key in the `services` table. */
const HOME_SERVICES: readonly ServiceKey[] = ["protect_ride", "escort", "hourly"];

export type ServicePricing = Partial<Record<ServiceKey, PricingConfig>>;

/**
 * The price settings of each service in one city, straight from
 * `pricing_config` (a signed-in client may read them; the booking reads
 * the same rows). A failure, or a service with no row, simply leaves
 * that service out: Home then shows the card without a price.
 */
export async function fetchServicePricing(city: string): Promise<ServicePricing> {
  const pricing: ServicePricing = {};
  try {
    const { data } = await supabase.from("pricing_config").select("*, services!inner(key)").eq("city", city);
    for (const row of data ?? []) {
      const key = HOME_SERVICES.find((service) => service === row.services?.key);
      if (key) pricing[key] = pricingConfigFromRow(row);
    }
  } catch {
    // No network: the cards stay, the prices are left out.
  }
  return pricing;
}

export interface HomePrices {
  services: Partial<Record<ServiceKey, StartingPrice>>;
  situations: Partial<Record<BookingSituationKey, StartingPrice>>;
}

/**
 * What Home says each card costs at the least, at this moment: the
 * night tariff and the weekend window are the ones a booking made now
 * would get. A preview; the amount charged is always the server's.
 */
export function homePrices(pricing: ServicePricing, now: Date): HomePrices {
  const moment = { isNight: isNightPricingWindow(now), isWeekend: isWeekendPricingWindow(now) };
  const prices: HomePrices = { services: {}, situations: {} };

  for (const service of HOME_SERVICES) {
    const config = pricing[service];
    const price = config ? startingPrice(service, config, moment) : null;
    if (price) prices.services[service] = price;
  }

  // Both lists: a key they share has the same service and duration.
  for (const situation of [...BOOKING_SITUATIONS, ...BOOKING_SITUATIONS_FOR_OTHER]) {
    const config = pricing[situation.service];
    const price = config
      ? startingPrice(situation.service, config, {
          ...moment,
          hours: situation.durationHours ?? undefined,
          accompanyInside: situation.accompanyInside,
        })
      : null;
    if (price) prices.situations[situation.key] = price;
  }

  return prices;
}

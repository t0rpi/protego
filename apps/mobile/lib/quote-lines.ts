/**
 * compute_quote() returns raw internal labels (see supabase/migrations/
 * 20260804110003_compute_quote_v2_4.sql). This is the one place that
 * turns them into client-facing copy, for the offer in the booking
 * wizard and for the final summary on the mission screen.
 */
type Translate = (key: string, options?: Record<string, unknown>) => string;

export const QUOTE_LINE_KEYS: Record<string, string> = {
  base: "quote.lineBase",
  distance: "quote.lineDistance",
  distance_estimated: "quote.lineDistanceEstimated",
  minimum_adjustment: "quote.lineMinimumAdjustment",
  agent: "quote.lineAgent",
  vehicle: "quote.lineVehicle",
  client_vehicle: "quote.lineClientVeh",
  platform_fee: "quote.linePlatform",
  vat: "quote.lineVat",
  overage: "quote.lineOverage",
  door_to_door_included: "quote.lineDoorToDoor",
  wait_at_destination: "quote.lineWait",
  accompany_inside: "quote.lineAccompany",
  vehicle_km_surcharge: "quote.lineVehicleKmSurcharge",
  protection_mission: "quote.lineProtectionMission",
  next_leg: "quote.lineNextLeg",
  route_stop: "quote.lineRouteStop",
  return_leg: "quote.lineReturnLeg",
  vat_included: "quote.lineVatIncluded",
  extension_surcharge: "quote.lineExtensionSurcharge",
};

// The zones of pricing_config.zones, by key. A zone the app has no
// wording for is simply not named on the line.
const ZONE_KEYS: Record<string, string> = {
  city: "quote.zoneCity",
  metro: "quote.zoneMetro",
};

/** What compute_quote() adds to some lines besides the label and the amount. */
export interface QuoteLineExtras {
  zone?: string;
  blocks?: number;
  block_minutes?: number;
  /** On the surcharge for time added during the mission: how much more it costs, in percent. */
  pct?: number;
}

interface QuoteLineDetails {
  /** The computed route km, appended to the two distance labels. */
  distanceKm?: string;
  /** With both set, the agent line spells out "N agenți × M ore". */
  agentCount?: number;
  hours?: number;
  /** The mission's city, for the zone named on a zone-priced line. */
  city?: string;
  /** The line itself, when it carries a zone or a number of billed blocks. */
  line?: QuoteLineExtras;
  /** The offer was priced at the night tariff: said on the line whose price it changes. */
  isNight?: boolean;
}

export function formatQuoteLineLabel(label: string, t: Translate, details: QuoteLineDetails = {}): string {
  const { distanceKm, agentCount, hours, city, line, isNight } = details;
  // Night has its own price on the mission line and on the agent line;
  // the add-ons cost the same day and night.
  const night = isNight ? ` · ${t("quote.nightTag")}` : "";
  if (label === "protection_mission" || label === "next_leg") {
    const name = t(QUOTE_LINE_KEYS[label]);
    const zoneKey = line?.zone ? ZONE_KEYS[line.zone] : undefined;
    const tag = label === "protection_mission" ? night : "";
    if (!zoneKey) return `${name}${tag}`;
    const zone = line?.zone === "city" && !city ? t("quote.zoneCityPlain") : t(zoneKey, { city });
    return `${name} · ${zone}${tag}`;
  }
  if (label === "agent" && line?.blocks && line.block_minutes) {
    // Sold in blocks (Escort): the line says the minutes that were billed.
    const minuteLabel = t("quote.minuteCount", { count: line.blocks * line.block_minutes });
    if (agentCount === undefined) return `${t("quote.lineAgentMinutesPlain", { minuteLabel })}${night}`;
    return `${t("quote.lineAgent", { agentLabel: t("quote.agentCount", { count: agentCount }), hourLabel: minuteLabel })}${night}`;
  }
  if (label === "agent") {
    // The final summary does not know the real duration the server
    // billed, so it names the line without a multiplication it would
    // have to guess.
    if (agentCount === undefined || hours === undefined) return `${t("quote.lineAgentPlain")}${night}`;
    // P2e QA fix: real i18next pluralization needs a `count` per noun,
    // so each noun is its own translation key.
    const agentLabel = t("quote.agentCount", { count: agentCount });
    const hourLabel = t("quote.hourCount", { count: hours });
    return `${t("quote.lineAgent", { agentLabel, hourLabel })}${night}`;
  }
  if (label === "extension_surcharge") {
    // Time used past the booking costs more than booked time; the line
    // says by how much when the server sent it.
    const pct = typeof line?.pct === "number" && line.pct > 0 ? String(Math.round(line.pct * 100) / 100).replace(".", ",") : null;
    return pct ? t("quote.lineExtensionSurchargePct", { pct }) : t("quote.lineExtensionSurcharge");
  }
  const key = QUOTE_LINE_KEYS[label];
  const base = key ? t(key) : label;
  if ((label === "distance" || label === "distance_estimated") && distanceKm) {
    return `${base} ${t("quote.distanceKmSuffix", { km: distanceKm })}`;
  }
  return base;
}

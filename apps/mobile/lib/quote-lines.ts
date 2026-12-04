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
};

interface QuoteLineDetails {
  /** The computed route km, appended to the two distance labels. */
  distanceKm?: string;
  /** With both set, the agent line spells out "N agenți × M ore". */
  agentCount?: number;
  hours?: number;
}

export function formatQuoteLineLabel(label: string, t: Translate, details: QuoteLineDetails = {}): string {
  const { distanceKm, agentCount, hours } = details;
  if (label === "agent") {
    // The final summary does not know the real duration the server
    // billed, so it names the line without a multiplication it would
    // have to guess.
    if (agentCount === undefined || hours === undefined) return t("quote.lineAgentPlain");
    // P2e QA fix: real i18next pluralization needs a `count` per noun,
    // so each noun is its own translation key.
    const agentLabel = t("quote.agentCount", { count: agentCount });
    const hourLabel = t("quote.hourCount", { count: hours });
    return t("quote.lineAgent", { agentLabel, hourLabel });
  }
  const key = QUOTE_LINE_KEYS[label];
  const base = key ? t(key) : label;
  if ((label === "distance" || label === "distance_estimated") && distanceKm) {
    return `${base} ${t("quote.distanceKmSuffix", { km: distanceKm })}`;
  }
  return base;
}

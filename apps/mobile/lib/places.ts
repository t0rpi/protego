import { supabase } from "./supabase";

/**
 * Thin wrappers around the Places/Directions Edge Functions
 * (supabase/functions/places-autocomplete, /route-distance) — same
 * "no secret key in the app" pattern as lib/payments.ts. The real
 * Google Maps API key never reaches this app.
 */

export interface PlacePrediction {
  place_id: string;
  description: string;
  /** Google place types — tells a street from a numbered address or a
   * named place (see @protego/domain addressPrecision()). */
  types?: string[];
  /** Set for a geocoded address: Google matched the house number. */
  has_street_number?: boolean;
  /**
   * Where the place is, when the answer that produced it already said
   * so (typed text looked up for confirmation). Suggestions from the
   * list come without one.
   */
  location?: { lat: number; lng: number };
}

export async function autocompletePlaces(
  input: string,
  sessionToken: string
): Promise<PlacePrediction[]> {
  const { data, error } = await supabase.functions.invoke("places-autocomplete", {
    body: { input, sessiontoken: sessionToken },
  });
  if (error) throw error;
  return data.predictions ?? [];
}

export interface GeocodeResult {
  formatted_address: string;
  place_id: string;
  lat: number;
  lng: number;
  types?: string[];
  has_street_number?: boolean;
}

/**
 * Founder decision (2026-08-03): a free-typed address must be shown
 * back to the client as Google's normalized formatted_address for
 * confirmation before it's treated as the real pickup/destination —
 * "unirii 10" is genuinely ambiguous (Piata Unirii vs Strada Unirii),
 * and the confirmed address is what the agent gets dispatched to.
 */
export async function geocodeAddress(address: string): Promise<GeocodeResult | null> {
  const { data, error } = await supabase.functions.invoke("geocode-address", {
    body: { address },
  });
  if (error) throw error;
  return data.result ?? null;
}

/**
 * GPS auto-location (2026-08-04 founder decision) — reverse-geocodes a
 * device coordinate to the same formatted_address/place_id shape as
 * geocodeAddress, so a GPS fix goes through the exact same mandatory
 * confirmation path as any typed address (never dispatched on as raw
 * coordinates).
 */
export async function reverseGeocode(lat: number, lng: number): Promise<GeocodeResult | null> {
  const { data, error } = await supabase.functions.invoke("geocode-address", {
    body: { lat, lng },
  });
  if (error) throw error;
  return data.result ?? null;
}

/**
 * Everything Google names at a point chosen on the map, most exact
 * first, for @protego/domain's pinAddress() to choose from: where no
 * address is known the first answer is a location code, and the street
 * next to it comes second.
 *
 * One lookup, the same one reverseGeocode() makes. An older server
 * function answers with the first result only; that one is then all
 * there is to choose from.
 */
export async function reverseGeocodeForPin(lat: number, lng: number): Promise<GeocodeResult[]> {
  const { data, error } = await supabase.functions.invoke("geocode-address", {
    body: { lat, lng },
  });
  if (error) throw error;
  if (Array.isArray(data.candidates)) return data.candidates;
  return data.result ? [data.result] : [];
}

/**
 * Prefers a selected suggestion's place_id for each endpoint when
 * available; falls back to geocoding the raw typed text server-side
 * otherwise. This matters — most real bookings never tap a suggestion
 * for both fields, and requiring place_ids for both silently produced
 * the same default-estimate quote for every address (founder QA
 * finding, 2026-08-03).
 */
interface RouteEndpointParams {
  originPlaceId?: string | null;
  destinationPlaceId?: string | null;
  originAddress?: string;
  destinationAddress?: string;
  /**
   * The pickup as the point confirmed on the map. When given, the route
   * starts there and the origin's place id and address are not used.
   */
  originPoint?: { lat: number; lng: number } | null;
}

function routeBody(params: RouteEndpointParams) {
  return {
    origin_place_id: params.originPlaceId ?? undefined,
    destination_place_id: params.destinationPlaceId ?? undefined,
    origin_address: params.originAddress,
    destination_address: params.destinationAddress,
    origin_lat: params.originPoint?.lat,
    origin_lng: params.originPoint?.lng,
  };
}

export async function computeRouteDistanceKm(params: RouteEndpointParams): Promise<number> {
  const { data, error } = await supabase.functions.invoke("route-distance", {
    body: routeBody(params),
  });
  if (error) throw error;
  return data.distance_km;
}

export interface RouteResult {
  distance_km: number;
  /** Google encoded polyline — decode with @protego/domain's decodePolyline(). */
  polyline: string | null;
  origin: { lat: number; lng: number } | null;
  destination: { lat: number; lng: number } | null;
}

/**
 * Pass B: the same route-distance Edge Function, but returns the full
 * response (polyline + resolved origin/destination coordinates) for the
 * booking route step's Map slot preview — not just the distance number
 * computeRouteDistanceKm() extracts. One request either way; this is
 * just a richer read of the same response.
 */
export async function computeRoute(params: RouteEndpointParams): Promise<RouteResult> {
  const { data, error } = await supabase.functions.invoke("route-distance", {
    body: routeBody(params),
  });
  if (error) throw error;
  return data;
}

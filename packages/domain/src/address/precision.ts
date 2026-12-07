/**
 * How exact a confirmed address is — the point Google hands back for it
 * is where the agent is sent and where the route distance is measured
 * from, so "a street" and "a door" are not the same thing.
 *
 * - "exact":  a numbered address or a named place (hotel, station, mall).
 * - "street": a street with no number. Google answers with one point
 *             somewhere along it; on a long street that can be a
 *             kilometre from the client's door.
 * - "area":   a city, a district, a postal code. Not a place an agent
 *             can be sent to.
 *
 * `types` are Google's place types, as returned by Places Autocomplete
 * and by Geocoding (https://developers.google.com/maps/documentation/places/web-service/place-types).
 */
export type AddressPrecision = "exact" | "street" | "area";

const EXACT_TYPES = new Set([
  "street_address",
  "premise",
  "subpremise",
  "intersection",
  "establishment",
  "point_of_interest",
  "airport",
  "train_station",
  "bus_station",
  "transit_station",
  "plus_code",
]);

const AREA_TYPES = new Set([
  "locality",
  "sublocality",
  "sublocality_level_1",
  "sublocality_level_2",
  "neighborhood",
  "postal_code",
  "postal_town",
  "administrative_area_level_1",
  "administrative_area_level_2",
  "administrative_area_level_3",
  "country",
]);

export function addressPrecision(types: readonly string[], hasStreetNumber = false): AddressPrecision {
  if (hasStreetNumber) return "exact";
  if (types.some((type) => EXACT_TYPES.has(type))) return "exact";
  if (types.includes("route")) return "street";
  if (types.some((type) => AREA_TYPES.has(type))) return "area";
  // No types at all (an address confirmed before types were recorded,
  // or a test address) or a type this list does not know: accepted, as
  // every confirmed address was before this check existed.
  return "exact";
}

/**
 * Puts a house number into a street-level address as Google writes it:
 * "Strada Alexandru Cazaban, Oradea, România" + "59"
 *   -> "Strada Alexandru Cazaban 59, Oradea, România".
 */
export function withStreetNumber(streetAddress: string, number: string): string {
  const trimmedNumber = number.trim();
  if (!trimmedNumber) return streetAddress;
  const comma = streetAddress.indexOf(",");
  if (comma === -1) return `${streetAddress.trim()} ${trimmedNumber}`;
  return `${streetAddress.slice(0, comma).trim()} ${trimmedNumber}${streetAddress.slice(comma)}`;
}

/** One of Google's answers for a point, as far as choosing among them needs. */
export interface PinCandidate {
  formatted_address: string;
  place_id: string;
  types?: readonly string[];
  has_street_number?: boolean;
}

export interface PinAddress<T extends PinCandidate> {
  place: T;
  /**
   * True when the address is not the pin's own spot but the nearest one
   * Google can name: the pin stands where no address is known (a car
   * park, a yard, a field next to a road). The address is then read as
   * "near ...", and the pin's point is what the agent is sent to.
   */
  near: boolean;
}

/**
 * The address to show for a point chosen on the map, from Google's
 * answers for that point (most exact first).
 *
 * Where no address is known Google answers first with a location code
 * ("2XP9+J3 Oradea"): exact, and unreadable to a client, an agent or a
 * dispatcher. The first answer a person can read is used instead - a
 * numbered address, a named place or a street - and marked `near` when
 * it was not the first one.
 *
 * Null when none of the answers is something an agent can be sent to
 * (only a code, a district, a city): the pin has to move closer to a
 * street, or the address has to be typed.
 *
 * Stricter than addressPrecision() on purpose: that one accepts types
 * it does not know, as every typed address was before it existed; an
 * answer nobody typed has to be recognised to be used.
 */
export function pinAddress<T extends PinCandidate>(candidates: readonly T[]): PinAddress<T> | null {
  const first = candidates[0];
  if (!first) return null;
  for (const candidate of candidates) {
    if (isReadablePlace(candidate)) return { place: candidate, near: candidate !== first };
  }
  return null;
}

function isReadablePlace(candidate: PinCandidate): boolean {
  const types = candidate.types ?? [];
  if (types.includes("plus_code")) return false;
  if (candidate.has_street_number === true) return true;
  if (types.includes("route")) return true;
  return types.some((type) => EXACT_TYPES.has(type));
}

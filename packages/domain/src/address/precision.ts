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

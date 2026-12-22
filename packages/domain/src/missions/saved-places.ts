/**
 * The shortcuts under "Unde mergi?" (audit of 2026-12-11, proposal B7):
 * the client's own saved places (home, work), the city's quick places
 * (the station, the airport) and the destinations of their latest
 * missions. Pure rules; the screen does the reading and the lookups.
 */
import { addressPrecision, type AddressPrecision } from "../address/precision";
import type { RebookedAddress } from "./mission-end";

export type SavedPlaceKind = "home" | "work";
export const SAVED_PLACE_KINDS: readonly SavedPlaceKind[] = ["home", "work"];

/** A row of `saved_places`, as far as the booking needs it. */
export interface SavedPlace {
  kind: SavedPlaceKind;
  address: string;
  place_id: string;
  lat: number | null;
  lng: number | null;
  precision: "exact" | "street";
}

/** A confirmed address as the booking holds it. */
export interface ConfirmedPlace {
  address: string;
  placeId: string | null;
  precision: AddressPrecision | null;
  numberStatus: "notFound" | "skipped" | null;
  point?: { lat: number; lng: number } | null;
}

/**
 * What is stored when a confirmed address is saved. Null for an address
 * the booking itself would not go on with: unconfirmed, a whole town, or
 * a street whose number was never asked about.
 */
export function placeToSave(kind: SavedPlaceKind, place: ConfirmedPlace): SavedPlace | null {
  const address = place.address.trim();
  if (!place.placeId || address.length < 5) return null;
  if (place.precision !== "exact" && place.precision !== "street") return null;
  if (place.precision === "street" && place.numberStatus === null) return null;
  return {
    kind,
    address,
    place_id: place.placeId,
    lat: place.point ? place.point.lat : null,
    lng: place.point ? place.point.lng : null,
    precision: place.precision,
  };
}

/**
 * A saved place as a confirmed address of a new booking: nothing is
 * looked up again. A street-level one was saved after its number had
 * been asked about, so it is not asked about again.
 */
export function savedPlaceAsAddress(place: SavedPlace): Omit<RebookedAddress, "point" | "numberStatus"> & {
  numberStatus: "notFound" | null;
  point: { lat: number; lng: number } | null;
} {
  return {
    address: place.address,
    placeId: place.place_id,
    precision: place.precision,
    numberStatus: place.precision === "street" ? "notFound" : null,
    point: place.lat !== null && place.lng !== null ? { lat: Number(place.lat), lng: Number(place.lng) } : null,
  };
}

/** Whether the confirmed address is already saved as this kind. */
export function isSavedAs(saved: readonly SavedPlace[], kind: SavedPlaceKind, place: ConfirmedPlace): boolean {
  return saved.some((row) => row.kind === kind && row.place_id === place.placeId && row.address === place.address.trim());
}

export type QuickPlaceKey = "station" | "airport";

export interface QuickPlace {
  key: QuickPlaceKey;
  /** What is looked up on the map when the shortcut is tapped. */
  query: string;
}

/**
 * The quick places of a city, from the `quick_places` setting:
 * `{ "Oradea": [{ "key": "station", "query": "Gara Oradea" }, …] }`.
 * Anything not shaped like that is left out; a city without any has no
 * such shortcuts.
 */
export function quickPlacesFor(setting: unknown, city: string): QuickPlace[] {
  if (!setting || typeof setting !== "object") return [];
  const list = (setting as Record<string, unknown>)[city];
  if (!Array.isArray(list)) return [];
  const seen = new Set<string>();
  const places: QuickPlace[] = [];
  for (const item of list) {
    if (!item || typeof item !== "object") continue;
    const { key, query } = item as { key?: unknown; query?: unknown };
    if (key !== "station" && key !== "airport") continue;
    if (typeof query !== "string" || query.trim().length < 3 || seen.has(key)) continue;
    seen.add(key);
    places.push({ key, query: query.trim() });
  }
  return places;
}

/**
 * The destinations of the client's latest missions, newest first, each
 * once, without the ones already offered as a saved place.
 */
export function recentDestinations(
  rows: readonly { destination_address: string | null }[],
  saved: readonly SavedPlace[],
  limit = 3
): string[] {
  const offered = new Set(saved.map((place) => place.address.trim().toLowerCase()));
  const recent: string[] = [];
  for (const row of rows) {
    const address = (row.destination_address ?? "").trim();
    if (address.length < 5) continue;
    const key = address.toLowerCase();
    if (offered.has(key)) continue;
    offered.add(key);
    recent.push(address);
    if (recent.length >= limit) break;
  }
  return recent;
}

/** A suggestion of the address search, as far as a quick place needs it. */
export interface PlaceSuggestion {
  place_id: string;
  description: string;
  types?: readonly string[];
  has_street_number?: boolean;
  location?: { lat: number; lng: number };
}

/**
 * The place a quick shortcut stands for, from what the address search
 * suggests for its text: the first suggestion that is a place an agent
 * can be sent to (a named place or a numbered address), under the name
 * the search gives it — "Gara Oradea, Piața București, Oradea, România".
 *
 * The search is used, and not the plain address lookup, because a
 * station or an airport is a name, not an address: seen on the real map
 * on 2026-12-22, the lookup of "Gara Oradea" answered with the name of
 * the district around it. Null when nothing suggested will do.
 */
export function quickPlaceFromSuggestions(
  suggestions: readonly PlaceSuggestion[]
): { address: string; placeId: string; precision: "exact"; numberStatus: null; point: { lat: number; lng: number } | null } | null {
  for (const suggestion of suggestions) {
    if (!suggestion.place_id || !suggestion.description?.trim()) continue;
    if (addressPrecision(suggestion.types ?? [], suggestion.has_street_number === true) !== "exact") continue;
    return {
      address: suggestion.description.trim(),
      placeId: suggestion.place_id,
      precision: "exact",
      numberStatus: null,
      point: suggestion.location ?? null,
    };
  }
  return null;
}

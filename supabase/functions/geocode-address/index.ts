// M7 QA fix — founder decision: a free-typed address must never be
// silently geocoded and dispatched on without the client seeing and
// confirming Google's normalized formatted_address first ("unirii 10"
// is genuinely ambiguous between Piata Unirii and Strada Unirii -- an
// operational risk, not just a UX nicety). Returns the top geocoding
// result's formatted_address + place_id so the client can show a
// "Folosim adresa: X" confirmation, and so the confirmed place_id can
// be used exactly like a tapped autocomplete suggestion afterwards.
// Same server-only key trust boundary as the other Maps functions.
//
// GPS auto-location (2026-08-04 founder decision): the same reverse-
// confirmation requirement applies to a device GPS fix -- coordinates
// are never dispatched on directly, only the formatted_address Google
// returns for them, through this same endpoint (reverse geocoding is
// the same Geocoding API, just keyed by `latlng` instead of `address`).
import { corsHeaders, getCallerUserId, getGoogleMapsApiKey, jsonResponse } from "../_shared/clients.ts";

/** How many of Google's answers for a point are handed to the app. */
const MAX_CANDIDATES = 6;

/** The fields of a Geocoding API result this function reads. */
interface GoogleGeocodeResult {
  formatted_address: string;
  place_id: string;
  geometry: { location: { lat: number; lng: number } };
  types?: string[];
  address_components?: { types?: string[] }[];
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    await getCallerUserId(req);

    const { address, lat, lng } = await req.json();
    const apiKey = getGoogleMapsApiKey();
    const url = new URL("https://maps.googleapis.com/maps/api/geocode/json");

    const isPoint = typeof lat === "number" && typeof lng === "number";
    if (isPoint) {
      url.searchParams.set("latlng", `${lat},${lng}`);
    } else if (typeof address === "string" && address.trim().length >= 5) {
      url.searchParams.set("address", address);
    } else {
      return jsonResponse({ result: null });
    }
    url.searchParams.set("region", "ro");
    // Same language as the suggestions, so a confirmed address reads
    // "România", not "Romania", next to the ones picked from the list.
    url.searchParams.set("language", "ro");
    url.searchParams.set("key", apiKey);

    const res = await fetch(url);
    const data = await res.json();

    if (data.status === "ZERO_RESULTS") {
      return jsonResponse({ result: null });
    }
    if (data.status !== "OK" || !data.results?.length) {
      return jsonResponse({ error: `Geocoding API error: ${data.status}` }, 502);
    }

    const describe = (found: GoogleGeocodeResult) => {
      const components = found.address_components ?? [];
      return {
        formatted_address: found.formatted_address,
        place_id: found.place_id,
        lat: found.geometry.location.lat,
        lng: found.geometry.location.lng,
        // How exact the match is. Asked for "Strada X 59", Google answers
        // with the street alone when it does not know that number: the
        // result then has no street_number component. The app must know,
        // because the distance is measured to this point.
        types: found.types ?? [],
        has_street_number: components.some((c) => (c.types ?? []).includes("street_number")),
      };
    };

    const found = data.results as GoogleGeocodeResult[];
    const result = describe(found[0]);
    if (!isPoint) {
      return jsonResponse({ result });
    }
    // For a point on the map Google's first answer is often a code
    // ("2XP9+J3 Oradea") where no address is known: exact, and unreadable
    // to a person. The next answers name the nearest street. The app
    // chooses among them (pinAddress in @protego/domain, where the rule
    // is tested); this function only hands them over, most exact first.
    // `result` stays the first one, for app versions that read only it.
    return jsonResponse({ result, candidates: found.slice(0, MAX_CANDIDATES).map(describe) });
  } catch (error) {
    return jsonResponse({ error: error instanceof Error ? error.message : "unknown error" }, 500);
  }
});

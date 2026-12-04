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

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    await getCallerUserId(req);

    const { address, lat, lng } = await req.json();
    const apiKey = getGoogleMapsApiKey();
    const url = new URL("https://maps.googleapis.com/maps/api/geocode/json");

    if (typeof lat === "number" && typeof lng === "number") {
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

    const top = data.results[0];
    const components = (top.address_components ?? []) as { types?: string[] }[];
    return jsonResponse({
      result: {
        formatted_address: top.formatted_address as string,
        place_id: top.place_id as string,
        lat: top.geometry.location.lat as number,
        lng: top.geometry.location.lng as number,
        // How exact the match is. Asked for "Strada X 59", Google answers
        // with the street alone when it does not know that number: the
        // result then has no street_number component. The app must know,
        // because the distance is measured to this point.
        types: (top.types ?? []) as string[],
        has_street_number: components.some((c) => (c.types ?? []).includes("street_number")),
      },
    });
  } catch (error) {
    return jsonResponse({ error: error instanceof Error ? error.message : "unknown error" }, 500);
  }
});

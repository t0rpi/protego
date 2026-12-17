// M7 QA fix — proxies Google Places Autocomplete (New) so the mobile app
// never holds the real Google Maps API key (same server-only trust
// boundary as Stripe: see _shared/clients.ts's getGoogleMapsApiKey()).
// Requires a valid Protego session so an unauthenticated caller can't
// hammer our Google Cloud billing through this function.
//
// Uses Places API (New) (POST places:autocomplete), not the legacy GET
// /maps/api/place/autocomplete/json endpoint — the founder's Google
// Cloud key is restricted to "Places API (New)" + Routes + Geocoding
// only, so the legacy endpoint would be rejected outright.
import { corsHeaders, getCallerUserId, getGoogleMapsApiKey, jsonResponse } from "../_shared/clients.ts";

// Suggestions lean toward the pilot area. Left to itself, Google leans
// toward the network address the request comes from, and here that is
// this server's, not the client's: "Piața Unirii 1" brought București,
// Brașov and Sibiu and nothing from Oradea until the client typed the
// city too (seen on the test address, 2026-12-10).
//
// A bias, not a limit: an address typed in full anywhere in Romania is
// still found, and the offer then says whether it is inside the service
// area. Not a price and not read from pricing_config: this runs on
// every few keystrokes and only orders the list.
const PILOT_AREA_BIAS = {
  circle: {
    // Piața Unirii, Oradea: the point the app's maps open on
    // (packages/ui/src/maps/google-map.ts, DEFAULT_CENTER).
    center: { latitude: 47.0722, longitude: 21.9211 },
    // Metres. Covers the metropolitan zone of the price list (to 25 km);
    // Google accepts at most 50,000.
    radius: 30000.0,
  },
};

interface PlacePredictionNew {
  placePrediction?: {
    placeId: string;
    text?: { text?: string };
    types?: string[];
  };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    await getCallerUserId(req);

    const { input, sessiontoken } = await req.json();
    if (!input || typeof input !== "string" || input.trim().length < 3) {
      return jsonResponse({ predictions: [] });
    }

    const apiKey = getGoogleMapsApiKey();

    const res = await fetch("https://places.googleapis.com/v1/places:autocomplete", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Goog-Api-Key": apiKey,
      },
      body: JSON.stringify({
        input,
        languageCode: "ro",
        // Pilot scope is Oradea/Romania only (CLAUDE.md/MASTERPROMPT:
        // Oradea is the confirmed pilot city) — restricting results
        // keeps suggestions relevant and Places usage cheaper.
        includedRegionCodes: ["ro"],
        locationBias: PILOT_AREA_BIAS,
        ...(typeof sessiontoken === "string" ? { sessionToken: sessiontoken } : {}),
      }),
    });
    const data = await res.json();

    if (!res.ok) {
      return jsonResponse({ error: `Places API error: ${data.error?.message ?? res.status}` }, 502);
    }

    const predictions = ((data.suggestions ?? []) as PlacePredictionNew[])
      .filter((s) => s.placePrediction?.placeId)
      .map((s) => ({
        place_id: s.placePrediction!.placeId,
        description: s.placePrediction!.text?.text ?? "",
        // What kind of place this is ("route" = a street without a
        // number, "street_address", "establishment", "locality"…). The
        // app uses it to tell an exact address from a whole street.
        types: s.placePrediction!.types ?? [],
      }));

    return jsonResponse({ predictions });
  } catch (error) {
    return jsonResponse({ error: error instanceof Error ? error.message : "unknown error" }, 500);
  }
});

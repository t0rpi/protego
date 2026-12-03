import type { PlacePrediction } from "./places";

/**
 * Test-only tools. Founder decision 2026-12-03: until launch the app is
 * built and walked through with DEMO data, visibly marked as such, and
 * everything DEMO is replaced before the store release.
 *
 * On in development (`expo start`) and in builds that opt in with
 * EXPO_PUBLIC_DEMO_TOOLS=1 (a staging build). A store build is neither,
 * so nothing behind this flag exists there. Do NOT set that variable in
 * a production build profile — it is on the launch-gate checklist.
 */
export const DEMO_TOOLS_ENABLED = __DEV__ || process.env.EXPO_PUBLIC_DEMO_TOOLS === "1";

/**
 * Stand-in addresses for when the address lookup itself is down (seen
 * 2026-12-03: the Maps key was rejected and no booking could get past
 * its first step, so nothing after it could be tested). The text says
 * DEMO so it stays recognisable wherever the mission shows up — the
 * dispatcher console, the agent's brief.
 */
export const DEMO_PLACES: Record<"pickup" | "destination", PlacePrediction> = {
  pickup: { place_id: "demo-pickup", description: "DEMO · Piața Unirii 1, Oradea" },
  destination: { place_id: "demo-destination", description: "DEMO · Aeroportul Oradea" },
};

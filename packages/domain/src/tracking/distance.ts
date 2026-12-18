import type { LatLng } from "./map";

/** Metres between two points on the ground, in a straight line. */
export function metersBetween(a: LatLng, b: LatLng): number {
  const toRad = (degrees: number) => (degrees * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * 6371000 * Math.asin(Math.min(1, Math.sqrt(h)));
}

/**
 * How far the agent is from the meeting point, as the client's mission
 * screen says it while the agent is on the way ("La 1,2 km de locul de
 * întâlnire", audit of 2026-12-11, proposal J4). Worked out from the
 * two positions the app already has: nothing is asked of a map service
 * for it.
 *
 * It is the straight-line distance, so it is said in round figures and
 * never as if it were measured along the streets: kilometres to one
 * decimal from one kilometre up, metres to the nearest fifty below
 * that, and "a few steps" under fifty metres, where a phone's position
 * cannot tell one side of a street from the other.
 */
export type AgentDistance =
  | { unit: "steps" }
  | { unit: "m"; value: number }
  | { unit: "km"; value: number };

export function agentDistance(agent: LatLng, client: LatLng): AgentDistance {
  const meters = metersBetween(agent, client);
  if (meters < 50) return { unit: "steps" };
  // 975 m and up reads as "1 km": a round "1000 m" would look measured.
  if (meters < 975) return { unit: "m", value: Math.round(meters / 50) * 50 };
  return { unit: "km", value: Math.round(meters / 100) / 10 };
}

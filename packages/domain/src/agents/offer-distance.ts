/**
 * How far the meeting place is, on an agent's offer (founder,
 * 2026-12-23: an agent sees the area and how far it is before
 * accepting; the address and the client stay hidden until then).
 *
 * The server gives the meeting point rounded to a cell of about a
 * kilometre (agent_mission_briefs.pickup_area_lat/lng); the phone knows
 * where the agent is. The distance is the straight line between the
 * two, said in whole kilometres and never as less than one: the cell
 * itself is that wide, and a street route is always longer.
 */
import { metersBetween } from "../tracking/distance";
import type { LatLng } from "../tracking/map";

function usable(point: LatLng | null | undefined): point is LatLng {
  return (
    !!point &&
    Number.isFinite(point.lat) &&
    Number.isFinite(point.lng) &&
    Math.abs(point.lat) <= 90 &&
    Math.abs(point.lng) <= 180
  );
}

/** Whole kilometres from the agent to the area of the meeting place; null when either is not known. */
export function offerDistanceKm(agent: LatLng | null | undefined, area: LatLng | null | undefined): number | null {
  if (!usable(agent) || !usable(area)) return null;
  return Math.max(1, Math.round(metersBetween(agent, area) / 1000));
}

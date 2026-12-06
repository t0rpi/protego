import type { LatLng } from "./map";

/**
 * Turn-by-turn navigation is not something PROTEGO draws itself: the
 * agent's map shows where the client is, and one tap hands the trip to
 * the maps app the agent already drives with. This file decides where
 * that tap leads and builds the links; it draws nothing.
 */

/** Which part of the mission the agent is travelling on, if any. */
export type AgentNavigationLeg = "pickup" | "destination" | "return";

/**
 * Where "Navighează" should lead for a mission in this state, or null
 * when there is nowhere to drive to: the agent is already with the
 * client (arrived), is protecting someone at a fixed place (an Hourly
 * booking has no destination), or the mission is over.
 *
 * On a round trip, once the agent has marked the way back, the trip
 * ends where it began: at the pickup address.
 */
export function agentNavigationLeg(params: {
  status: string;
  hasDestination: boolean;
  returnStarted: boolean;
}): AgentNavigationLeg | null {
  if (params.status === "assigned" || params.status === "enroute") return "pickup";
  if (params.status !== "active") return null;
  if (params.returnStarted) return "return";
  return params.hasDestination ? "destination" : null;
}

export interface NavigationTarget {
  /** The point itself, when the address has been found on the map. */
  point?: LatLng | null;
  /** The address as written, used only when there is no point. */
  address?: string | null;
}

export interface NavigationLinks {
  googleMaps: string;
  waze: string;
}

/**
 * Links that open directions to the target in Google Maps and in Waze.
 * Both are the apps' own public link formats: on a phone they open the
 * app when it is installed and the website when it is not.
 *
 * Only the place travels in the link: coordinates when they are known
 * (exact, where an address can be read two ways), the address text when
 * they are not. Never the client's name, the mission or who is asking.
 * Returns null when there is nothing to navigate to.
 */
export function navigationLinks(target: NavigationTarget): NavigationLinks | null {
  const point = target.point;
  if (point && Number.isFinite(point.lat) && Number.isFinite(point.lng)) {
    // Six decimals is about ten centimetres: more than a street needs.
    const place = encodeURIComponent(`${point.lat.toFixed(6)},${point.lng.toFixed(6)}`);
    return {
      googleMaps: `https://www.google.com/maps/dir/?api=1&destination=${place}`,
      waze: `https://waze.com/ul?ll=${place}&navigate=yes`,
    };
  }
  const address = (target.address ?? "").trim();
  if (address.length === 0) return null;
  const place = encodeURIComponent(address);
  return {
    googleMaps: `https://www.google.com/maps/dir/?api=1&destination=${place}`,
    waze: `https://waze.com/ul?q=${place}&navigate=yes`,
  };
}

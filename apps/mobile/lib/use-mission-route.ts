import { useEffect, useRef, useState } from "react";
import { computeRoute, geocodeAddress } from "./places";

export interface MissionRoute {
  origin: { lat: number; lng: number } | null;
  destination: { lat: number; lng: number } | null;
  /** Google encoded polyline; null when there is no destination. */
  polyline: string | null;
}

/**
 * The points a mission's map needs.
 *
 * A mission stores its addresses as text and, when the client chose the
 * pickup on the map, the pickup's exact point (missions.pickup_lat/lng).
 * This is where they become pins: the route when there is a
 * destination, the pickup alone when there is not. With a stored point
 * the pickup pin is that point, and the route starts from it. It asks once per distinct pair of
 * addresses: the screens that use it re-read their mission every few
 * seconds, and each question to Google is counted.
 *
 * Returns null until the answer arrives, when there is no pickup
 * address yet (an agent before accepting), or when the lookup fails; a
 * map is an aid, never something a screen should break on.
 */
export function useMissionRoute(
  pickupAddress: string | null | undefined,
  destinationAddress: string | null | undefined,
  pickupPoint?: { lat: number; lng: number } | null
): MissionRoute | null {
  const [route, setRoute] = useState<MissionRoute | null>(null);
  const askedFor = useRef<string | null>(null);
  const pointLat = pickupPoint?.lat ?? null;
  const pointLng = pickupPoint?.lng ?? null;

  useEffect(() => {
    if (!pickupAddress) {
      askedFor.current = null;
      // eslint-disable-next-line react-hooks/set-state-in-effect -- clearing a stale route when the address disappears is intended
      setRoute(null);
      return;
    }
    const point = pointLat !== null && pointLng !== null ? { lat: pointLat, lng: pointLng } : null;
    const key = `${pickupAddress}|${destinationAddress ?? ""}|${point ? `${point.lat},${point.lng}` : ""}`;
    if (askedFor.current === key) return;
    askedFor.current = key;

    let cancelled = false;
    if (destinationAddress) {
      computeRoute({ originAddress: pickupAddress, destinationAddress, originPoint: point })
        .then((result) => {
          // The stored point is the pickup, to the metre; the route's own
          // start is where Google put the car on the nearest road.
          if (!cancelled) {
            setRoute({ origin: point ?? result.origin, destination: result.destination, polyline: result.polyline });
          }
        })
        .catch(() => {
          // No route, but the pickup itself is known: the map can still show it.
          if (!cancelled) setRoute(point ? { origin: point, destination: null, polyline: null } : null);
        });
    } else if (point) {
      // Nothing to ask: the mission carries its pickup point.
      setRoute({ origin: point, destination: null, polyline: null });
    } else {
      geocodeAddress(pickupAddress)
        .then((result) => {
          if (cancelled) return;
          setRoute(result ? { origin: { lat: result.lat, lng: result.lng }, destination: null, polyline: null } : null);
        })
        .catch(() => {
          if (!cancelled) setRoute(null);
        });
    }
    return () => {
      cancelled = true;
    };
  }, [pickupAddress, destinationAddress, pointLat, pointLng]);

  return route;
}

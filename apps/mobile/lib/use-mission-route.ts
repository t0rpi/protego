import { useEffect, useRef, useState } from "react";
import { computeRoute, geocodeAddress } from "./places";

export interface MissionRoute {
  origin: { lat: number; lng: number } | null;
  destination: { lat: number; lng: number } | null;
  /** Google encoded polyline; null when there is no destination. */
  polyline: string | null;
}

/**
 * The points a mission's map needs, from its two text addresses.
 *
 * Missions store addresses as text, never coordinates, so this is where
 * they become pins: the route when there is a destination, the pickup
 * point alone when there is not. It asks once per distinct pair of
 * addresses: the screens that use it re-read their mission every few
 * seconds, and each question to Google is counted.
 *
 * Returns null until the answer arrives, when there is no pickup
 * address yet (an agent before accepting), or when the lookup fails; a
 * map is an aid, never something a screen should break on.
 */
export function useMissionRoute(
  pickupAddress: string | null | undefined,
  destinationAddress: string | null | undefined
): MissionRoute | null {
  const [route, setRoute] = useState<MissionRoute | null>(null);
  const askedFor = useRef<string | null>(null);

  useEffect(() => {
    if (!pickupAddress) {
      askedFor.current = null;
      // eslint-disable-next-line react-hooks/set-state-in-effect -- clearing a stale route when the address disappears is intended
      setRoute(null);
      return;
    }
    const key = `${pickupAddress}|${destinationAddress ?? ""}`;
    if (askedFor.current === key) return;
    askedFor.current = key;

    let cancelled = false;
    if (destinationAddress) {
      computeRoute({ originAddress: pickupAddress, destinationAddress })
        .then((result) => {
          if (!cancelled) setRoute({ origin: result.origin, destination: result.destination, polyline: result.polyline });
        })
        .catch(() => {
          if (!cancelled) setRoute(null);
        });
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
  }, [pickupAddress, destinationAddress]);

  return route;
}

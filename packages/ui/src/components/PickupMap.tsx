import { useEffect, useRef } from "react";
import type { LatLng } from "@protego/domain";
import { getMapFrameUrl } from "../maps/config";
import { MapFrameView } from "./MapFrameView";

export interface PickupMapProps {
  height?: number;
  /** Where the map opens. Null opens on the pilot city. */
  initialCenter?: LatLng | null;
  /**
   * A place to jump to (the person's own position, an address they
   * typed). `key` changes each time the jump should happen again.
   */
  moveTo?: { lat: number; lng: number; key: string | number } | null;
  /** The person's own position, drawn apart from the pin. */
  ownPosition?: { lat: number; lng: number; accuracyMeters?: number | null } | null;
  /** The person started moving the map. */
  onMoveStart?: () => void;
  /** The map came to rest; the pin points here. */
  onCenterChange?: (center: LatLng) => void;
  /** "My place" was pressed. */
  onMyLocationPress?: () => void;
  /** True once the real map is on screen; false when it cannot be shown. */
  onAvailabilityChange?: (available: boolean) => void;
  /**
   * The way to the destination, shown on this same map in place of the
   * pin once both ends are known. Null or left out: the map is for
   * choosing the pickup. While a route is shown, moving the map says
   * nothing about the pickup and no move is reported.
   */
  route?: { origin: LatLng; destination: LatLng; encodedPolyline?: string | null } | null;
  /** "Move the pickup" was pressed while the route was shown. */
  onAdjustPickupPress?: () => void;
  labels: {
    satellite: string;
    map: string;
    zoomIn: string;
    zoomOut: string;
    myLocation: string;
    pin: string;
    /** The button that goes back from the route to the pin. Needed with `route`. */
    adjustPickup?: string;
    /** What the two ends of the route are called, for screen readers. */
    routeOrigin?: string;
    routeDestination?: string;
  };
}

/**
 * The pickup map, in the installed app: the web app's pickup map shown
 * inside a frame (MapFrameView), when the app was built with the
 * address of the map page. Without it, or when the page cannot be
 * reached, there is no map to move a pin on: the screen is told so
 * (onAvailabilityChange(false)) and keeps its address field. The
 * browser build has its own file, PickupMap.web.tsx.
 */
export function PickupMap(props: PickupMapProps) {
  const frameUrl = getMapFrameUrl();
  const {
    height = 280,
    onMoveStart,
    onCenterChange,
    onMyLocationPress,
    onAdjustPickupPress,
    onAvailabilityChange,
  } = props;

  // A build that has no map page says so once; the frame says the rest.
  const tellAvailable = useRef(onAvailabilityChange);
  useEffect(() => {
    tellAvailable.current = onAvailabilityChange;
  });
  useEffect(() => {
    if (!frameUrl) tellAvailable.current?.(false);
  }, [frameUrl]);

  if (!frameUrl) return null;
  return (
    <MapFrameView
      frameUrl={frameUrl}
      kind="pickup"
      // The functions among the inputs do not cross to the page; what the
      // person does comes back as events, below.
      props={{ ...props }}
      height={height}
      onFailed={() => onAvailabilityChange?.(false)}
      onEvent={(event) => {
        if (event.type === "available") onAvailabilityChange?.(event.value);
        else if (event.type === "moveStart") onMoveStart?.();
        else if (event.type === "centerChange")
          onCenterChange?.({ lat: event.lat, lng: event.lng });
        else if (event.type === "myLocationPress") onMyLocationPress?.();
        else if (event.type === "adjustPickupPress") onAdjustPickupPress?.();
      }}
    />
  );
}

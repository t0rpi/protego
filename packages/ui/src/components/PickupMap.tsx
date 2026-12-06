import type { LatLng } from "@protego/domain";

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
  labels: { satellite: string; map: string; zoomIn: string; zoomOut: string; myLocation: string; pin: string };
}

/**
 * The installed app has no real map yet (it comes with the native build,
 * "treapta 2"), so there is nothing to move a pin on: the booking keeps
 * its address field there. The browser build has its own file,
 * PickupMap.web.tsx.
 */
export function PickupMap(_props: PickupMapProps) {
  return null;
}

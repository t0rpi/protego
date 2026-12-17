/**
 * How sure the device has to be of its own position for a booking to
 * take that position as the pickup place without asking (audit of
 * 2026-12-11, proposal B1: "when we have your location, the pickup is
 * set on it by itself").
 *
 * An agent is sent to the pickup, so "we have your location" means a
 * position good to a doorway or two, as a phone gives outdoors or on a
 * known Wi-Fi. A position good to a few hundred metres (a laptop placed
 * by its network, a phone deep indoors) only moves the map there: the
 * client then puts the pin on the place or types the address, as before.
 */
export const AUTO_PICKUP_MAX_ACCURACY_METERS = 50;

/**
 * Whether a position this accurate may become the pickup by itself.
 * A position that does not say how accurate it is, is not trusted.
 */
export function isPositionGoodForPickup(accuracyMeters: number | null | undefined): boolean {
  return (
    typeof accuracyMeters === "number" &&
    Number.isFinite(accuracyMeters) &&
    accuracyMeters >= 0 &&
    accuracyMeters <= AUTO_PICKUP_MAX_ACCURACY_METERS
  );
}

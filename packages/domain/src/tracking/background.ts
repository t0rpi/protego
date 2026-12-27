import { TRACKING_PERSIST_INTERVAL_SECONDS } from "./constants";

/**
 * The rules of the agent's position while the phone is in a pocket
 * (apps/mobile/lib/mission-tracking.ts). The phone hands the app a
 * batch of positions whenever it has some; these three functions decide
 * which one to send, whether it is time to send, and when to stop. They
 * touch nothing, so they are tested without a phone.
 */

/** One position as the phone reports it. */
export interface ReportedPosition {
  coords: { latitude: number; longitude: number };
  /** When the phone read it, in milliseconds. */
  timestamp: number;
}

/**
 * The newest usable position of a batch, or null when there is none.
 * Usable: both numbers are real numbers inside the globe. A phone can
 * report NaN or 0,0-like nonsense when it has no fix.
 */
export function newestPosition(
  batch: readonly ReportedPosition[] | null | undefined
): { lat: number; lng: number } | null {
  let best: ReportedPosition | null = null;
  for (const position of batch ?? []) {
    const { latitude, longitude } = position?.coords ?? {};
    if (typeof latitude !== "number" || typeof longitude !== "number") continue;
    if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) continue;
    if (Math.abs(latitude) > 90 || Math.abs(longitude) > 180) continue;
    if (!best || position.timestamp >= best.timestamp) best = position;
  }
  return best ? { lat: best.coords.latitude, lng: best.coords.longitude } : null;
}

/**
 * Whether a position should go to the server now. The phone can report
 * every second; the server keeps one point every
 * TRACKING_PERSIST_INTERVAL_SECONDS, the same rhythm the open screen
 * uses. A second of slack keeps a report that arrives a moment early
 * from waiting a whole interval more.
 */
export function isTimeToSendPosition(lastSentAt: number | null, now: number): boolean {
  if (lastSentAt === null) return true;
  return now - lastSentAt >= TRACKING_PERSIST_INTERVAL_SECONDS * 1000 - 1000;
}

/**
 * The server's two ways of saying "this mission no longer takes
 * positions from you" (record_mission_location, 20260731120001): the
 * mission left the stages in which it is followed, or the agent is not
 * on it. After either, the phone stops reporting by itself; any other
 * failure (no signal, a server hiccup) is tried again at the next point.
 */
export function isTrackingOverRefusal(message: string | null | undefined): boolean {
  const said = (message ?? "").toLowerCase();
  return (
    said.includes("not in an active tracking window") ||
    said.includes("only the assigned agent can record a location")
  );
}

/** The stages of a mission in which the agent's position is followed. */
export const TRACKED_MISSION_STATUSES = ["enroute", "arrived", "active"] as const;

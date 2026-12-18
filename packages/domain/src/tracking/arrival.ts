/**
 * In how many minutes the agent reaches the meeting point, as the
 * client's mission screen says it while the agent is on the way
 * ("ajunge în aproximativ 4 minute"; asked for by the founder on
 * 2026-12-18).
 *
 * It is worked out from what the screen sees: how fast the agent has
 * been closing the distance since the screen first saw them. Nothing is
 * asked of a map service, so it costs nothing, and it corrects itself
 * whether the agent drives, walks or waits at a light.
 *
 * It is an estimate and is always worded as one. It is never shown
 * while an agent is still being looked for, and never in Shield.
 */

/** The agent as the screen saw them once: how far from the meeting point, and when. */
export interface AgentSighting {
  /** Straight-line metres to the meeting point. */
  meters: number;
  /** When the agent's phone reported that position. */
  atMs: number;
}

export interface ArrivalInput {
  /** The first sighting since the agent set off, as far as this screen knows. */
  first: AgentSighting;
  /** The latest one. */
  latest: AgentSighting;
  /**
   * "car" when the agent comes with the PROTEGO vehicle: a usual city
   * speed is assumed until their own movement says otherwise. "unknown"
   * otherwise: nothing is assumed, and no time is said until they have
   * been seen moving.
   */
  travel: "car" | "unknown";
  /** The clock now: a position that is too old says nothing about the arrival. */
  nowMs: number;
}

/**
 * Straight-line closing speed assumed for a car in town before it has
 * been watched: about 28 km/h along the streets, which run some 30%
 * longer than the straight line.
 */
export const CAR_CLOSING_SPEED_MPS = 6;
/** The assumption counts as this many seconds of watching, so it fades as real movement comes in. */
export const ASSUMED_SPEED_WEIGHT_SECONDS = 90;
/** Without an assumption, a time is said only after this much watching… */
export const MIN_WATCH_SECONDS = 45;
/** …and this much ground covered towards the meeting point. */
export const MIN_WATCH_METERS = 100;
/** A position older than this is not used for a time of arrival. */
export const STALE_POSITION_SECONDS = 120;
/** Under this distance the screen says "a few steps", not minutes. */
export const NEARLY_THERE_METERS = 50;
/** No estimate is worth saying beyond this. */
export const MAX_ARRIVAL_MINUTES = 90;

// Slower than a slow walk, an estimate would only grow without end.
const SLOWEST_MPS = 0.7;
// Faster than this in a straight line is a position jump, not a car in town.
const FASTEST_MPS = 20;

/**
 * Minutes until the agent arrives, or null when there is nothing honest
 * to say: too close to count, the position is old, the agent has not
 * been seen moving, or the figure would be too large to mean anything.
 *
 * Whole minutes up to fifteen, the nearest five above that.
 */
export function arrivalMinutes(input: ArrivalInput): number | null {
  const { first, latest, travel, nowMs } = input;
  if (!Number.isFinite(latest.meters) || !Number.isFinite(first.meters)) return null;
  if (latest.meters < NEARLY_THERE_METERS) return null;
  if (nowMs - latest.atMs > STALE_POSITION_SECONDS * 1000) return null;

  const watchedSeconds = Math.max(0, (latest.atMs - first.atMs) / 1000);
  // Ground covered towards the meeting point. A detour that takes the
  // agent further away for a moment counts as none, not as negative.
  const closedMeters = Math.max(0, first.meters - latest.meters);

  let speed: number;
  if (travel === "car") {
    speed =
      (CAR_CLOSING_SPEED_MPS * ASSUMED_SPEED_WEIGHT_SECONDS + closedMeters) /
      (ASSUMED_SPEED_WEIGHT_SECONDS + watchedSeconds);
  } else {
    if (watchedSeconds < MIN_WATCH_SECONDS || closedMeters < MIN_WATCH_METERS) return null;
    speed = closedMeters / watchedSeconds;
  }
  speed = Math.min(FASTEST_MPS, Math.max(SLOWEST_MPS, speed));

  const minutes = Math.max(1, Math.ceil(latest.meters / speed / 60));
  if (minutes > MAX_ARRIVAL_MINUTES) return null;
  return minutes <= 15 ? minutes : Math.round(minutes / 5) * 5;
}

/**
 * The missions of the day, for the dispatcher's console.
 *
 * The console showed a mission from the moment it was paid until it
 * ended, and then nothing: a dispatcher coming on shift at noon could
 * not see what the morning had been, and a mission closed by mistake
 * vanished from every list. "Today" is the Romanian calendar day,
 * whatever clock the computer in the dispatch room is set to.
 *
 * Pure: the caller supplies the clock.
 */
const DISPATCH_TIME_ZONE = "Europe/Bucharest";

/** The statuses a mission does not leave. */
export const ENDED_MISSION_STATUSES = [
  "done",
  "cancelled_client",
  "cancelled_agent",
  "cancelled_dispatcher",
  "no_agent_available",
] as const;

const ENDED = new Set<string>(ENDED_MISSION_STATUSES);

/** How far the wall clock of a time zone is ahead of UTC at an instant, in milliseconds. */
function zoneOffsetMs(at: Date, timeZone: string): number | null {
  try {
    const parts = new Intl.DateTimeFormat("en-GB", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    }).formatToParts(at);
    const read = (type: string) => Number(parts.find((part) => part.type === type)?.value);
    const wall = Date.UTC(
      read("year"),
      read("month") - 1,
      read("day"),
      read("hour") % 24,
      read("minute"),
      read("second")
    );
    if (!Number.isFinite(wall)) return null;
    return wall - Math.floor(at.getTime() / 1000) * 1000;
  } catch {
    return null;
  }
}

/**
 * The first moment of the calendar day `now` falls in, on Romanian time
 * (or another zone's). On the two days a year the clocks change, the
 * day starts with the offset it had at midnight, not the one it has now.
 */
export function startOfDayIn(now: Date, timeZone: string = DISPATCH_TIME_ZONE): Date {
  const offsetNow = zoneOffsetMs(now, timeZone);
  if (offsetNow === null) {
    // A runtime without time-zone data: the computer's own day.
    return new Date(now.getFullYear(), now.getMonth(), now.getDate());
  }
  const wall = new Date(now.getTime() + offsetNow);
  const midnightWall = Date.UTC(wall.getUTCFullYear(), wall.getUTCMonth(), wall.getUTCDate());
  const start = new Date(midnightWall - offsetNow);
  const offsetAtStart = zoneOffsetMs(start, timeZone);
  return offsetAtStart !== null && offsetAtStart !== offsetNow ? new Date(midnightWall - offsetAtStart) : start;
}

export interface EndedMissionFacts {
  status: string;
  /** Set when protection was completed (missions.completed_at). */
  completed_at: string | null;
  /** The last change of the row: for a cancelled mission, the cancellation. */
  updated_at: string | null;
}

/** When a mission ended; null for one that has not, or whose row carries no time. */
export function missionEndedAt(mission: EndedMissionFacts): Date | null {
  if (!ENDED.has(mission.status)) return null;
  const stamp = mission.completed_at ?? mission.updated_at;
  if (!stamp) return null;
  const at = new Date(stamp);
  return Number.isNaN(at.getTime()) ? null : at;
}

/**
 * The missions that ended in the calendar day of `now`, the latest
 * first, each with the moment it ended.
 */
export function endedToday<T extends EndedMissionFacts>(
  missions: readonly T[],
  now: Date,
  timeZone: string = DISPATCH_TIME_ZONE
): (T & { endedAt: Date })[] {
  const dayStart = startOfDayIn(now, timeZone).getTime();
  const rows: (T & { endedAt: Date })[] = [];
  for (const mission of missions) {
    const endedAt = missionEndedAt(mission);
    if (endedAt === null) continue;
    const at = endedAt.getTime();
    if (at < dayStart || at > now.getTime()) continue;
    rows.push({ ...mission, endedAt });
  }
  return rows.sort((a, b) => b.endedAt.getTime() - a.endedAt.getTime());
}

/**
 * How a mission ended, as the dispatcher reads it. A mission closed
 * from the console carries the cause the dispatcher chose
 * (missions.close_cause): on the company, or on the client.
 */
export type MissionOutcome =
  | "done"
  | "cancelled_client"
  | "cancelled_agent"
  | "closed_company"
  | "closed_client"
  | "closed"
  | "no_agent";

export function missionOutcome(status: string, closeCause: string | null | undefined): MissionOutcome | null {
  switch (status) {
    case "done":
      return "done";
    case "cancelled_client":
      return "cancelled_client";
    case "cancelled_agent":
      return "cancelled_agent";
    case "no_agent_available":
      return "no_agent";
    case "cancelled_dispatcher":
      return closeCause === "company" ? "closed_company" : closeCause === "client" ? "closed_client" : "closed";
    default:
      return null;
  }
}

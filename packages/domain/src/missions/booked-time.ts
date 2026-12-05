/**
 * Where a mission sold by time (Escort, Hourly) stands against the time
 * the client booked. Founder decision C18 (2026-12-04): five minutes
 * before the booked time ends the client is asked whether to extend;
 * past the end, the started intervals are charged from the interval
 * held in reserve on the card.
 *
 * Pure: the caller supplies the clock.
 */
export type BookedTimePhase = "running" | "ending" | "over";

export interface BookedTimeInput {
  /** When protection started (missions.started_at). */
  startedAt: Date;
  /** Hours booked at the start (missions.duration_hours). */
  bookedHours: number;
  /** Hours added by extensions the client has paid for. */
  paidExtensionHours?: number;
  now: Date;
  /** How long before the end the client is asked. */
  warnMinutes?: number;
}

export interface BookedTimeStatus {
  endsAt: Date;
  /** Minutes until the booked time ends, rounded up; 0 once it has. */
  minutesLeft: number;
  /** Whole minutes past the booked end; 0 before it. */
  minutesOver: number;
  phase: BookedTimePhase;
}

export const EXTENSION_PROMPT_MINUTES = 5;

const MS_PER_MINUTE = 60_000;
const MS_PER_HOUR = 3_600_000;

export function bookedTimeStatus(input: BookedTimeInput): BookedTimeStatus {
  const warnMinutes = input.warnMinutes ?? EXTENSION_PROMPT_MINUTES;
  const hours = Math.max(input.bookedHours, 0) + Math.max(input.paidExtensionHours ?? 0, 0);
  const endsAt = new Date(input.startedAt.getTime() + hours * MS_PER_HOUR);
  const msLeft = endsAt.getTime() - input.now.getTime();

  if (msLeft <= 0) {
    return { endsAt, minutesLeft: 0, minutesOver: Math.floor(Math.abs(msLeft) / MS_PER_MINUTE), phase: "over" };
  }

  return {
    endsAt,
    minutesLeft: Math.ceil(msLeft / MS_PER_MINUTE),
    minutesOver: 0,
    phase: msLeft <= warnMinutes * MS_PER_MINUTE ? "ending" : "running",
  };
}

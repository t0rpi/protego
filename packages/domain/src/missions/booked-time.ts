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

/**
 * Where a mission past its booked time stands against the interval held
 * in reserve on the card (pricing_config.hold_extra_hours).
 *
 * Inside the reserve, the started intervals are still paid for. Past it
 * nothing more can be charged, and no screen stopped the mission or
 * called anyone: a founder's test mission ran 34 minutes past a
 * 30-minute reserve with the console showing only "depășit cu 34 min"
 * on its row (2026-12-23). The console calls the dispatcher at each of
 * the two moments; a mission is never ended by a rule, only by a person.
 */
export type OverrunStage = "in_reserve" | "past_reserve";

export interface OverrunStatus {
  stage: OverrunStage;
  /** Whole minutes of the reserve still unused; 0 once it is spent. */
  reserveMinutesLeft: number;
}

export function overrunStatus(minutesOver: number, reserveHours: number): OverrunStatus {
  const reserveMinutes = Math.round(Math.max(reserveHours, 0) * 60);
  const left = reserveMinutes - Math.max(minutesOver, 0);
  return left > 0 ? { stage: "in_reserve", reserveMinutesLeft: left } : { stage: "past_reserve", reserveMinutesLeft: 0 };
}

/**
 * What the client's and the agent's screens say about the time the
 * client paid for: the booked time, then the reserve, then nothing.
 *
 * The console has called the dispatcher at the two moments since
 * 2026-12-23; the two people standing next to each other read only
 * "Timpul rezervat s-a încheiat", before the reserve was spent and
 * after it alike. "over" is kept for a mission whose reserve could not
 * be read, or that has none: the screens then say what they said.
 */
export type PaidTimeStage = "running" | "ending" | "over" | "in_reserve" | "past_reserve";

export interface PaidTimeView {
  stage: PaidTimeStage;
  /** Whole minutes of the reserve still unused; null when no reserve is known. */
  reserveMinutesLeft: number | null;
}

export function paidTimeStage(time: BookedTimeStatus, reserveHours: number | null | undefined): PaidTimeView {
  if (time.phase !== "over") return { stage: time.phase, reserveMinutesLeft: null };
  const reserve = Number(reserveHours);
  if (reserveHours === null || reserveHours === undefined || !Number.isFinite(reserve) || reserve <= 0) {
    return { stage: "over", reserveMinutesLeft: null };
  }
  const overrun = overrunStatus(time.minutesOver, reserve);
  return { stage: overrun.stage, reserveMinutesLeft: overrun.reserveMinutesLeft };
}

/**
 * Ready-made starting points for a booking, shown on the client's Home
 * ("Retrag bani", "Mă întâlnesc cu un necunoscut", "Ies din club").
 *
 * They are NOT services: each one opens the booking of an existing MVP
 * service with the duration and the context already picked. The client
 * can change both. The context is then known, so the booking does not
 * ask for it a second time (it shows it, with a way to change it); the
 * question about a known threat is always asked and never answered in
 * advance, and a high-risk answer still goes to a dispatcher, so
 * nothing here confirms anything on its own. ("Trusted Meet" as a
 * product of its own stays in wave 2.)
 */
export type BookingContextKind = "usual" | "stranger" | "atm" | "club";

export type BookingSituationKey = "atm" | "stranger" | "club";

export interface BookingSituation {
  key: BookingSituationKey;
  service: "protect_ride" | "escort";
  /** Hours picked in advance; null where the service has no duration to pick. */
  durationHours: number | null;
  contextKind: BookingContextKind;
}

export const BOOKING_SITUATIONS: readonly BookingSituation[] = [
  { key: "atm", service: "escort", durationHours: 0.5, contextKind: "atm" },
  { key: "stranger", service: "escort", durationHours: 1, contextKind: "stranger" },
  { key: "club", service: "protect_ride", durationHours: null, contextKind: "club" },
];

const CONTEXT_KINDS: readonly BookingContextKind[] = ["usual", "stranger", "atm", "club"];

/** The address a situation opens: the service's booking, with the preset in the query. */
export function bookingSituationPath(situation: BookingSituation): string {
  const query = [`context=${situation.contextKind}`];
  if (situation.durationHours !== null) query.push(`duration=${situation.durationHours}`);
  return `/booking/${situation.service}?${query.join("&")}`;
}

export interface BookingPreset {
  durationHours: number | null;
  contextKind: BookingContextKind | null;
}

function single(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

/**
 * Reads the two optional parameters a booking can be opened with. They
 * come from an address, so anyone can type anything there: a context
 * outside the list is ignored, and so is a duration the service does
 * not offer (`allowedDurations` is the list of buttons on the screen).
 */
export function parseBookingPreset(
  params: { duration?: string | string[]; context?: string | string[] },
  allowedDurations: readonly number[]
): BookingPreset {
  const context = single(params.context);
  const contextKind = CONTEXT_KINDS.find((kind) => kind === context) ?? null;

  const duration = Number(single(params.duration));
  const durationHours = allowedDurations.find((hours) => hours === duration) ?? null;

  return { durationHours, contextKind };
}

/**
 * Whether the booking asks what kind of trip this is. A booking opened
 * from a situation already knows; one opened from the list of services
 * does not (audit of 2026-12-11, proposal F3).
 */
export function asksContextKind(preset: BookingPreset): boolean {
  return preset.contextKind === null;
}

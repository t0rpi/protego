/**
 * Ready-made starting points for a booking, shown first on the client's
 * Home under "Ce ai de făcut?" ("Ies din club", "Retrag bani", "Rezerv
 * pentru cineva drag"…). Home starts from what the person has to do,
 * not from the name of a service (audit of 2026-12-11, proposals S1
 * and S2).
 *
 * They are NOT services: each one opens the booking of an existing MVP
 * service with what is already known picked in advance: the duration,
 * the context, or that the booking is for someone else. The client can
 * change all of it. A known context is not asked for a second time (the
 * booking shows it, with a way to change it); the question about a
 * known threat is always asked and never answered in advance, and a
 * high-risk answer still goes to a dispatcher, so nothing here confirms
 * anything on its own. ("Trusted Meet" as a product of its own stays in
 * wave 2.)
 *
 * The contexts are the ones the database knows
 * (public.mission_context_kind). A new situation uses one of them, or
 * none; a new context would be a change on the server.
 */
export type BookingContextKind = "usual" | "stranger" | "atm" | "club";

export type BookingSituationKey = "club" | "late" | "atm" | "stranger" | "station" | "someone";

export interface BookingSituation {
  key: BookingSituationKey;
  service: "protect_ride" | "escort";
  /** Hours picked in advance; null where the service has no duration to pick. */
  durationHours: number | null;
  /** Null: the situation says nothing about the context, so the booking asks. */
  contextKind: BookingContextKind | null;
  /** The booking is for another person: the client says for whom before going on. */
  forOther: boolean;
}

/** In the order Home shows them, two to a row. */
export const BOOKING_SITUATIONS: readonly BookingSituation[] = [
  { key: "club", service: "protect_ride", durationHours: null, contextKind: "club", forOther: false },
  { key: "late", service: "protect_ride", durationHours: null, contextKind: "usual", forOther: false },
  { key: "atm", service: "escort", durationHours: 0.5, contextKind: "atm", forOther: false },
  { key: "stranger", service: "escort", durationHours: 1, contextKind: "stranger", forOther: false },
  { key: "station", service: "protect_ride", durationHours: null, contextKind: "usual", forOther: false },
  { key: "someone", service: "protect_ride", durationHours: null, contextKind: null, forOther: true },
];

const CONTEXT_KINDS: readonly BookingContextKind[] = ["usual", "stranger", "atm", "club"];

/** The address a situation opens: the service's booking, with the preset in the query. */
export function bookingSituationPath(situation: BookingSituation): string {
  const query: string[] = [];
  if (situation.contextKind !== null) query.push(`context=${situation.contextKind}`);
  if (situation.durationHours !== null) query.push(`duration=${situation.durationHours}`);
  if (situation.forOther) query.push("for=other");
  return `/booking/${situation.service}${query.length > 0 ? `?${query.join("&")}` : ""}`;
}

export interface BookingPreset {
  durationHours: number | null;
  contextKind: BookingContextKind | null;
  /** True: the booking was opened as "for someone else". */
  forOther: boolean;
}

function single(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

/**
 * Reads the optional parameters a booking can be opened with. They come
 * from an address, so anyone can type anything there: a context outside
 * the list is ignored, and so is a duration the service does not offer
 * (`allowedDurations` is the list of buttons on the screen). "For
 * someone else" is only ever the exact word the situation writes.
 */
export function parseBookingPreset(
  params: { duration?: string | string[]; context?: string | string[]; for?: string | string[] },
  allowedDurations: readonly number[]
): BookingPreset {
  const context = single(params.context);
  const contextKind = CONTEXT_KINDS.find((kind) => kind === context) ?? null;

  const duration = Number(single(params.duration));
  const durationHours = allowedDurations.find((hours) => hours === duration) ?? null;

  return { durationHours, contextKind, forOther: single(params.for) === "other" };
}

/**
 * Whether the booking still waits to hear for whom it is. Opened as
 * "for someone else" (`BookingPreset.forOther`), it does not assume
 * "for me": until the client picks a person (or says it is for
 * themselves after all), the step does not go on. Opened any other
 * way, "for me" stands, as before.
 */
export function awaitsPersonChoice(openedForOther: boolean, personChosen: boolean): boolean {
  return openedForOther && !personChosen;
}

/**
 * Whether the booking asks what kind of trip this is. A booking opened
 * from a situation already knows; one opened from the list of services
 * does not (audit of 2026-12-11, proposal F3).
 */
export function asksContextKind(preset: BookingPreset): boolean {
  return preset.contextKind === null;
}

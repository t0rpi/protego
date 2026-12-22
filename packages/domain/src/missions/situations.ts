/**
 * Ready-made starting points for a booking, shown first on the client's
 * Home under "Ce ai de făcut?" ("Ies din club", "Retrag bani", "Merg la
 * un eveniment"…). Home starts from what the person has to do, not from
 * the name of a service (audit of 2026-12-11, proposals S1 and S2).
 *
 * They are NOT services: each one opens the booking of an existing MVP
 * service with what is already known picked in advance: the duration
 * and the context. The client can change both. A known context is not
 * asked for a second time (the booking shows it, with a way to change
 * it); the question about a known threat is always asked and never
 * answered in advance, and a high-risk answer still goes to a
 * dispatcher, so nothing here confirms anything on its own. ("Trusted
 * Meet" as a product of its own stays in wave 2.)
 *
 * Every service has at least one situation (founder, 2026-12-17): three
 * open Protect Ride, two Escort, one Hourly. Whether a booking is for
 * the client or for someone dear is not a situation: Home asks it once,
 * above them, and it then holds for whatever is opened (`forOther`
 * below). For someone dear Home shows a list of its own, said about
 * that person ("Se întoarce târziu acasă"), with the same split between
 * the services.
 *
 * Two of them are about a child: the way to school or to kindergarten.
 * The founder's decision of 2026-12-17, against the wave plan and with
 * the legal question on minors still open. In the PROTEGO car, only
 * children over 135 cm (it has no child seat): Protect Ride. A smaller
 * child goes in the family's own car, where the seat already is, driven
 * by the agent: Escort with the client's vehicle. Either way: booked by
 * the parent, handed over and received by an adult, never sent without
 * a dispatcher. The rest of PROTEGO Kids stays in wave 2: the recurring
 * school run, the same agent every time, a photo at each handover,
 * stored parental consent, agents cleared for minors. None of that is
 * built; no real client is served before it is settled with the lawyer.
 *
 * The contexts are the ones the database knows
 * (public.mission_context_kind). A new situation uses one of them; a
 * new context would be a change on the server.
 */
export type BookingContextKind = "usual" | "stranger" | "atm" | "club";

export type BookingService = "protect_ride" | "escort" | "hourly";

export type BookingSituationKey =
  | "club"
  | "late"
  | "station"
  | "atm"
  | "school"
  | "kindergarten"
  | "errand"
  | "stranger"
  | "event";

export interface BookingSituation {
  key: BookingSituationKey;
  service: BookingService;
  /** Hours picked in advance; null where the booking starts from the service's own shortest time. */
  durationHours: number | null;
  contextKind: BookingContextKind;
  /**
   * The card itself says "with your car": the booking opens with the
   * client's own vehicle picked (the agent drives it). Escort and
   * Hourly only; the client can still change it.
   */
  ownVehicle?: boolean;
  /**
   * The card is about going inside somewhere: the Protect Ride opens
   * with "the agent comes in with you" already switched on. The client
   * can still switch it off.
   */
  accompanyInside?: boolean;
}

/** In the order Home shows them, two to a row. */
export const BOOKING_SITUATIONS: readonly BookingSituation[] = [
  { key: "club", service: "protect_ride", durationHours: null, contextKind: "club" },
  { key: "late", service: "protect_ride", durationHours: null, contextKind: "usual" },
  { key: "station", service: "protect_ride", durationHours: null, contextKind: "usual" },
  // Price steps (audit P13, 2026-12-22): nothing under an hour is sold
  // as an Escort, so "I take out money" is a ride there with the agent
  // coming in, not half an hour of Escort.
  { key: "atm", service: "protect_ride", durationHours: null, contextKind: "atm", accompanyInside: true },
  { key: "stranger", service: "escort", durationHours: 1, contextKind: "stranger" },
  { key: "event", service: "hourly", durationHours: null, contextKind: "usual" },
];

/**
 * The list Home shows after "Pentru cineva drag". The same starting
 * points where they fit another person as they are; the child's way to
 * school takes the place of the club (coming home late covers it), the
 * small child's way to kindergarten that of the meeting with a
 * stranger, and an errand with someone at their side (the doctor, the
 * bank) that of the cash machine.
 */
export const BOOKING_SITUATIONS_FOR_OTHER: readonly BookingSituation[] = [
  { key: "school", service: "protect_ride", durationHours: null, contextKind: "usual" },
  { key: "late", service: "protect_ride", durationHours: null, contextKind: "usual" },
  { key: "station", service: "protect_ride", durationHours: null, contextKind: "usual" },
  { key: "kindergarten", service: "escort", durationHours: 1, contextKind: "usual", ownVehicle: true },
  { key: "errand", service: "escort", durationHours: 1, contextKind: "usual" },
  { key: "event", service: "hourly", durationHours: null, contextKind: "usual" },
];

/**
 * Whether the person a booking is for was saved as a child
 * (public.protected_person_relation). The screens that know it say the
 * rules for a child: the client's booking, the dispatcher's console.
 */
export function isChildRelation(relation: string | null | undefined): boolean {
  return relation === "child";
}

export interface BookingOpening {
  /** The booking is for another person: the client says for whom before going on. */
  forOther?: boolean;
}

const CONTEXT_KINDS: readonly BookingContextKind[] = ["usual", "stranger", "atm", "club"];

/** The address a situation opens: the service's booking, with the preset in the query. */
export function bookingSituationPath(situation: BookingSituation, opening: BookingOpening = {}): string {
  const query = [`context=${situation.contextKind}`];
  if (situation.durationHours !== null) query.push(`duration=${situation.durationHours}`);
  if (opening.forOther) query.push("for=other");
  if (situation.ownVehicle) query.push("vehicle=own");
  if (situation.accompanyInside) query.push("inside=1");
  return `/booking/${situation.service}?${query.join("&")}`;
}

/** The address a service's own card opens: its booking, with nothing picked but for whom. */
export function bookingServicePath(service: BookingService, opening: BookingOpening = {}): string {
  return `/booking/${service}${opening.forOther ? "?for=other" : ""}`;
}

export interface BookingPreset {
  durationHours: number | null;
  contextKind: BookingContextKind | null;
  /** True: the booking was opened as "for someone else". */
  forOther: boolean;
  /** True: the booking was opened as "with my own car" (Escort and Hourly). */
  ownVehicle: boolean;
  /** True: the booking was opened with "the agent comes in with you" on (Protect Ride). */
  accompanyInside: boolean;
}

function single(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

/**
 * Reads the optional parameters a booking can be opened with. They come
 * from an address, so anyone can type anything there: a context outside
 * the list is ignored, and so is a duration the service does not offer
 * (`allowedDurations` is the list of buttons on the screen). "For
 * someone else" and "with my own car" are only ever the exact words
 * the situation writes.
 */
export function parseBookingPreset(
  params: {
    duration?: string | string[];
    context?: string | string[];
    for?: string | string[];
    vehicle?: string | string[];
    inside?: string | string[];
  },
  allowedDurations: readonly number[]
): BookingPreset {
  const context = single(params.context);
  const contextKind = CONTEXT_KINDS.find((kind) => kind === context) ?? null;

  const duration = Number(single(params.duration));
  const durationHours = allowedDurations.find((hours) => hours === duration) ?? null;

  return {
    durationHours,
    contextKind,
    forOther: single(params.for) === "other",
    ownVehicle: single(params.vehicle) === "own",
    accompanyInside: single(params.inside) === "1",
  };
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

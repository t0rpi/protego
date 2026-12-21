/**
 * Small rules of what the client sees once a mission is over, or when a
 * booking was never finished: what was taken from the card, how "book
 * again" opens the booking, and how an address of an earlier mission
 * becomes a confirmed address of a new one.
 */
import { addressPrecision, type AddressPrecision } from "../address/precision";

// ---------------------------------------------------------------------
// "Încasat de pe card" (audit of 2026-12-11, proposal K4)
// ---------------------------------------------------------------------

/** A row of `payments`, as far as the receipt needs it. */
export interface PaymentRow {
  stripe_payment_intent_id: string;
  type: string;
  status: string;
  amount: number;
}

/**
 * What was actually taken from the card for a mission: every payment the
 * bank confirmed as taken, each counted once.
 *
 * A hold that was only placed, released or refused took nothing. The
 * same payment can be written down twice (the hold, then its capture):
 * it counts once, with the amount that was captured.
 *
 * Null when nothing is confirmed yet: the bank's confirmation reaches
 * the server a few seconds after the mission ends, and the screen then
 * says nothing about it rather than "0 lei".
 */
export function chargedTotal(rows: readonly PaymentRow[]): number | null {
  const takenByPayment = new Map<string, number>();
  for (const row of rows) {
    if (row.status !== "succeeded") continue;
    if (row.type === "refund") continue;
    const amount = Number(row.amount);
    if (!Number.isFinite(amount) || amount <= 0) continue;
    const known = takenByPayment.get(row.stripe_payment_intent_id) ?? 0;
    if (amount > known) takenByPayment.set(row.stripe_payment_intent_id, amount);
  }
  if (takenByPayment.size === 0) return null;
  let total = 0;
  for (const amount of takenByPayment.values()) total += amount;
  return Math.round(total * 100) / 100;
}

// ---------------------------------------------------------------------
// A booking that was never finished
// ---------------------------------------------------------------------

/**
 * A mission the client started to book and left before the card step:
 * no agent, no code, nothing held on the card. The mission screen then
 * has nothing live to show.
 */
export function isUnfinishedBooking(status: string): boolean {
  return status === "draft" || status === "quoted";
}

// ---------------------------------------------------------------------
// "Rezervă din nou" (audit of 2026-12-11, proposal K2)
// ---------------------------------------------------------------------

const SERVICE_KEYS = ["protect_ride", "escort", "hourly"] as const;

/**
 * Where "Rezervă din nou" leads: the booking of the same service, told
 * which earlier mission to take the places from. Null for a mission
 * whose service the app does not book.
 */
export function rebookHref(mission: { id: string; service_key: string | null }): string | null {
  if (!mission.id) return null;
  const service = SERVICE_KEYS.find((key) => key === mission.service_key);
  if (!service) return null;
  return `/booking/${service}?again=${encodeURIComponent(mission.id)}`;
}

/** What a map lookup answers for a text address. */
export interface AddressLookup {
  formatted_address: string;
  place_id: string;
  lat: number;
  lng: number;
  types?: readonly string[];
  has_street_number?: boolean;
}

/** An address the booking can go on with (the booking screen's own shape). */
export interface RebookedAddress {
  address: string;
  placeId: string;
  precision: AddressPrecision;
  numberStatus: "notFound" | null;
  point: { lat: number; lng: number };
}

/**
 * An address of an earlier mission, looked up again, as a confirmed
 * address of the new booking.
 *
 * - Found down to the door: the address as the map writes it today.
 * - Found only as a street: the earlier text is kept. If it carries a
 *   number, that number was already asked for and travels in the text,
 *   for the agent; if it does not, the booking asks for it as it always
 *   does.
 * - Found only as a town or a district, or not at all: null. The client
 *   types the address; an agent cannot be sent to a district.
 */
export function rebookedAddress(storedText: string, lookup: AddressLookup | null): RebookedAddress | null {
  const text = storedText.trim();
  if (!text || !lookup || !lookup.place_id) return null;
  const precision = addressPrecision(lookup.types ?? [], lookup.has_street_number === true);
  if (precision === "area") return null;
  const point = { lat: lookup.lat, lng: lookup.lng };
  if (precision === "exact") {
    return {
      address: lookup.formatted_address,
      placeId: lookup.place_id,
      precision,
      numberStatus: null,
      point,
    };
  }
  // The number, if any, is in the part before the first comma: "Strada
  // Alexandru Cazaban 59, Oradea". A postcode further on is not one.
  const streetPart = text.split(",")[0] ?? "";
  const carriesNumber = /\d/.test(streetPart);
  return {
    address: carriesNumber ? text : lookup.formatted_address,
    placeId: lookup.place_id,
    precision,
    numberStatus: carriesNumber ? "notFound" : null,
    point,
  };
}

// ---------------------------------------------------------------------
// The rating and the message to dispatch (audit of 2026-12-11: K1, K3)
// ---------------------------------------------------------------------

/** The server keeps the same limits (migration 20261222100001). */
export const FEEDBACK_MAX_LENGTH = 1000;
export const FEEDBACK_MAX_MESSAGES = 3;

/** A rating is a whole number of stars from one to five. */
export function isRating(stars: number): boolean {
  return Number.isInteger(stars) && stars >= 1 && stars <= 5;
}

/**
 * What goes to dispatch from what the client typed: the text without the
 * spaces around it, or null when there is nothing to send or it is too
 * long to be sent.
 */
export function feedbackText(raw: string): string | null {
  const text = raw.trim();
  if (text.length < 1 || text.length > FEEDBACK_MAX_LENGTH) return null;
  return text;
}

/** How many more messages the client may send about a mission. */
export function feedbackLeft(sentCount: number): number {
  return Math.max(0, FEEDBACK_MAX_MESSAGES - Math.max(0, Math.floor(sentCount)));
}

/** Whether a mission is over, which is when a message to dispatch can be written. */
export function acceptsFeedback(status: string): boolean {
  return (
    status === "done" ||
    status === "cancelled_client" ||
    status === "cancelled_agent" ||
    status === "cancelled_dispatcher" ||
    status === "no_agent_available"
  );
}

/**
 * How the pickup is shown on the first screen of a booking: on one row
 * ("we pick you up from where you are"), or as the address field with
 * the map under it. First built for a ride (2026-12-22), then given to
 * Escort and Dedicated agent the same day: the place the agent comes to
 * is asked the same way whatever is booked.
 *
 * The row stands for the phone's own position only. A place typed, put
 * on the map by hand or carried over from an earlier booking keeps its
 * field and its map: there the client is the one saying where, and has
 * to see and be able to correct it.
 *
 * While the screen takes its first look for the position the row says
 * so. That look ends by itself (the phone answered, or a few seconds
 * passed) and never starts again: a later try, when the client taps the
 * field or "try again", must not take the field away from under them.
 */
export interface PickupRowInput {
  /** The client asked to change the pickup: the field stays open. */
  editing: boolean;
  /** A confirmed pickup address is set. */
  pickupReady: boolean;
  /** That address is the phone's own position, taken without asking. */
  pickupFromOwnPosition: boolean;
  /** The first look for the position has not ended yet. */
  firstLookPending: boolean;
}

export type PickupRowState = "own-position" | "looking" | "field";

export function pickupRowState(input: PickupRowInput): PickupRowState {
  if (input.editing) return "field";
  if (input.pickupReady) return input.pickupFromOwnPosition ? "own-position" : "field";
  return input.firstLookPending ? "looking" : "field";
}

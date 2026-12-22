import type { ServiceKey } from "../pricing/types";

/** The screens of a booking, after the service was chosen on Home. */
export type BookingStep = "where" | "mobility" | "options" | "review" | "payment" | "result";

// Escort and Dedicated Agent ask how the client travels: it changes the
// price, so it has a step of its own.
const WITH_MOBILITY: readonly BookingStep[] = ["where", "mobility", "review", "payment", "result"];

// Protect Ride always comes with the PROTEGO vehicle, so there is
// nothing to ask there. Since 2026-12-22 (the founder walked through it
// as a client: the first screen asked eight things at once and the paid
// options were one folded row on the last one) a ride is three screens
// and the card, each with one job: where to; how (the options in plain
// sight, each with its price, and when and for whom); confirm.
const RIDE: readonly BookingStep[] = ["where", "options", "review", "payment", "result"];

/** The steps of a booking of this service, in order. */
export function bookingSteps(serviceKey: ServiceKey): readonly BookingStep[] {
  return serviceKey === "protect_ride" ? RIDE : WITH_MOBILITY;
}

/** The step after this one; null after the last. */
export function nextBookingStep(serviceKey: ServiceKey, step: BookingStep): BookingStep | null {
  const steps = bookingSteps(serviceKey);
  const index = steps.indexOf(step);
  return index >= 0 ? (steps[index + 1] ?? null) : null;
}

/**
 * Where "back" leads. Null means there is no step to go back to: from
 * the first one "back" leaves the booking, and from the card there is
 * deliberately no way back — by then the mission has been priced on the
 * server, and pricing an already priced mission again is not a path the
 * booking has (it can only be given up and started again). The result
 * is the end.
 */
export function previousBookingStep(serviceKey: ServiceKey, step: BookingStep): BookingStep | null {
  if (step === "payment" || step === "result") return null;
  const steps = bookingSteps(serviceKey);
  const index = steps.indexOf(step);
  return index > 0 ? (steps[index - 1] ?? null) : null;
}

/**
 * What the progress bar shows. Choosing the service on Home counts as
 * step 1, so the first screen here is step 2.
 */
export function bookingStepPosition(serviceKey: ServiceKey, step: BookingStep): { current: number; total: number } {
  const steps = bookingSteps(serviceKey);
  const index = steps.indexOf(step);
  return { current: (index >= 0 ? index : 0) + 2, total: steps.length + 1 };
}

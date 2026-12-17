import type { ServiceKey } from "../pricing/types";

/** The screens of a booking, after the service was chosen on Home. */
export type BookingStep = "where" | "mobility" | "context" | "quote" | "payment" | "result";

// Escort and Dedicated Agent ask how the client travels: it changes the
// price, so it has a step of its own.
const WITH_MOBILITY: readonly BookingStep[] = ["where", "mobility", "context", "quote", "payment", "result"];

// Protect Ride always comes with the PROTEGO vehicle, so there is
// nothing to ask there. Its paid options (way back, waiting, the agent
// coming in, a stop) are chosen on the screen before the offer, from
// one row that opens (audit of 2026-12-11, proposal E1).
const RIDE: readonly BookingStep[] = ["where", "context", "quote", "payment", "result"];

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
 * the first one "back" leaves the booking, and from the offer there is
 * deliberately no way back — by then the mission has been priced on the
 * server, and pricing an already priced mission again is not a path the
 * booking has. The result is the end.
 */
export function previousBookingStep(serviceKey: ServiceKey, step: BookingStep): BookingStep | null {
  if (step === "quote" || step === "result") return null;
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

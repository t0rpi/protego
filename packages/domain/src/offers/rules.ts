/**
 * The mission offer window. How long an agent has to answer is a
 * setting on the server (dispatch_settings.offer_seconds: three minutes
 * during the pilot, founder decision of 2026-12-05; it used to be a
 * fixed 45 seconds). Every offer carries its own expires_at, and the
 * app's countdown is worked out from that, never from a constant here.
 */

/** Whether an offer's window has passed, as of `now` (defaults to the real clock). */
export function isOfferExpired(expiresAt: string, now: Date = new Date()): boolean {
  return now.getTime() > new Date(expiresAt).getTime();
}

/**
 * Seconds remaining on an offer's countdown, floored at 0 — feeds the
 * agent app's countdown ring directly (agentApp.offerTitle screen).
 */
export function secondsUntilOfferExpires(expiresAt: string, now: Date = new Date()): number {
  return Math.max(0, Math.round((new Date(expiresAt).getTime() - now.getTime()) / 1000));
}

/**
 * The countdown as the agent reads it: "2:45" while a minute or more is
 * left, "45s" in the last minute.
 */
export function formatOfferCountdown(seconds: number): string {
  const whole = Math.max(0, Math.floor(seconds));
  if (whole < 60) return `${whole}s`;
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
}

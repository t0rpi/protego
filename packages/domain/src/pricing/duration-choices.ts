/**
 * The durations a service sold in fixed steps offers (Escort: half-hour
 * steps), between the least that is billed and the longest booking the
 * settings allow (pricing_config: min_billing_hours, max_booking_hours,
 * block_minutes). With the pilot's settings: an hour and an hour and a
 * half; past that the client books a Dedicated agent, whose hour is
 * cheaper (price audit P13).
 */
export function blockDurationChoices(limits: {
  minHours: number | null | undefined;
  maxHours: number | null | undefined;
  blockMinutes: number | null | undefined;
}): number[] {
  const step = Number(limits.blockMinutes) > 0 ? Number(limits.blockMinutes) / 60 : 0.5;
  const max = Number(limits.maxHours);
  if (!Number.isFinite(max) || max <= 0) return [];
  // The least billed, rounded up to a whole step: nothing shorter is cheaper.
  const least = Number(limits.minHours) > 0 ? Number(limits.minHours) : step;
  const first = Math.ceil(least / step - 1e-9) * step;
  const choices: number[] = [];
  for (let hours = first; hours <= max + 1e-9 && choices.length < 48; hours += step) {
    choices.push(Math.round(hours * 100) / 100);
  }
  return choices;
}

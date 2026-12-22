/**
 * What the "extend" buttons of an active mission offer, as the server
 * tells it (mission_extension_offer()): the steps and their prices are
 * the server's, never worked out here. Since 2026-12-22 an extension is
 * sold in more than one size, and time added during a mission can cost
 * more than time booked from the start (pricing_config.coef_extension).
 *
 * Pure: these only read what the server sent and choose the words.
 */
export interface ExtensionStep {
  /** What one tap adds, in hours. */
  hours: number;
  /** What it costs: held on the card now, charged only if used. */
  total: number;
}

export interface ExtensionOffer {
  /** The sizes on offer, shortest first. Never empty. */
  steps: ExtensionStep[];
  /** The time bought so far: booked plus the extensions paid for. */
  boughtHours: number;
  /** By how much added time costs more than booked time, in percent; 0 = the same. */
  surchargePct: number;
}

function positiveNumber(value: unknown): number | null {
  const n = typeof value === "string" && value.trim() !== "" ? Number(value) : value;
  return typeof n === "number" && Number.isFinite(n) && n > 0 ? n : null;
}

/**
 * Null when the answer holds no step a button can show. A step with no
 * time or no price is left out; the rest are kept, shortest first.
 */
export function parseExtensionOffer(data: unknown): ExtensionOffer | null {
  if (data === null || typeof data !== "object") return null;
  const row = data as Record<string, unknown>;
  if (!Array.isArray(row.steps)) return null;
  const steps: ExtensionStep[] = [];
  for (const item of row.steps) {
    if (item === null || typeof item !== "object") continue;
    const step = item as Record<string, unknown>;
    const hours = positiveNumber(step.hours);
    const total = positiveNumber(step.total);
    if (hours !== null && total !== null) steps.push({ hours, total });
  }
  if (steps.length === 0) return null;
  steps.sort((x, y) => x.hours - y.hours);
  return {
    steps,
    boughtHours: positiveNumber(row.bought_hours) ?? 0,
    surchargePct: positiveNumber(row.surcharge_pct) ?? 0,
  };
}

/**
 * A time as it is said: in minutes ("90 de minute"), in hours ("3 ore"),
 * or in both ("2 ore și 30 de minute"). `count` is the minutes or the
 * hours; for both, `hours` and `minutes` are the two parts.
 */
export type TimeAmount =
  | { unit: "minutes"; count: number }
  | { unit: "hours"; count: number }
  | { unit: "mixed"; hours: number; minutes: number };

/** Up to here a time sold in minutes is said in minutes ("120 de minute"). */
const MINUTES_UP_TO_HOURS = 2;

/**
 * How a booked or added time is said. A service sold in minutes (Escort)
 * says minutes up to two hours, like its booking screen. Otherwise whole
 * hours are said as hours, under an hour as minutes, and the rest as
 * hours and minutes.
 */
export function timeAmount(hours: number, soldInMinutes: boolean): TimeAmount {
  const safe = Number.isFinite(hours) && hours > 0 ? hours : 0;
  const minutes = Math.round(safe * 60);
  if (soldInMinutes && minutes <= MINUTES_UP_TO_HOURS * 60) return { unit: "minutes", count: minutes };
  if (minutes % 60 === 0) return { unit: "hours", count: minutes / 60 };
  if (minutes < 60) return { unit: "minutes", count: minutes };
  return { unit: "mixed", hours: Math.floor(minutes / 60), minutes: minutes % 60 };
}

/**
 * The step on a button, or the time added so far: "+30 de minute",
 * "+1 oră", "1 oră și 30 de minute". Whole hours are said as hours
 * whatever the service (a step is never "+60 de minute").
 */
export function extensionStepAmount(hours: number): TimeAmount {
  return timeAmount(hours, false);
}

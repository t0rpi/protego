import i18n from "./i18n";

/**
 * Dates and times in the app's own language rather than the device's or
 * the browser's: a bare toLocaleDateString() printed "8/8/2026 01:18 AM"
 * inside a Romanian screen whenever the browser happened to be set to
 * US English. Amounts go through formatMoney() from @protego/domain.
 */
function locale(): string {
  return i18n.language?.startsWith("en") ? "en-GB" : "ro-RO";
}

export function formatDate(value: string | Date): string {
  return new Date(value).toLocaleDateString(locale(), {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  });
}

export function formatTime(value: string | Date, options: { seconds?: boolean } = {}): string {
  return new Date(value).toLocaleTimeString(locale(), {
    hour: "2-digit",
    minute: "2-digit",
    ...(options.seconds ? { second: "2-digit" as const } : {}),
  });
}

/** A day on a short label: "sâm., 19 dec." — the weekday, the day and the month, no year. */
export function formatDayLabel(value: string | Date): string {
  return new Date(value).toLocaleDateString(locale(), {
    weekday: "short",
    day: "numeric",
    month: "short",
  });
}

/**
 * Days and times a booking can be scheduled for, as the client picks
 * them from two short lists instead of typing a date (audit of
 * 2026-12-11, proposal C1). Everything here is in the device's own
 * time, which for a client in Romania is Romanian time; the server
 * stores the moment itself (missions.scheduled_at).
 *
 * How far ahead and in what steps are the screen's to say; nothing on
 * the server limits them yet.
 */

/** The first moment of each day on offer: today, then the following ones. */
export function scheduleDays(now: Date, count: number): Date[] {
  const days: Date[] = [];
  for (let offset = 0; offset < count; offset += 1) {
    days.push(new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset));
  }
  return days;
}

/**
 * The times of one day that can still be booked: every `stepMinutes`,
 * and no sooner than `leadMinutes` from now (anything sooner is "now"
 * or "in 30 minutes", which the screen offers on their own). A day
 * that is over, or today late in the evening, has none.
 */
export function scheduleSlots(day: Date, now: Date, stepMinutes: number, leadMinutes: number): Date[] {
  if (!(stepMinutes > 0)) return [];
  const earliest = now.getTime() + leadMinutes * 60 * 1000;
  const slots: Date[] = [];
  for (let minutes = 0; minutes < 24 * 60; minutes += stepMinutes) {
    const slot = new Date(day.getFullYear(), day.getMonth(), day.getDate(), 0, minutes);
    // A clock change can push the last steps into the next day.
    if (slot.getDate() !== day.getDate()) break;
    if (slot.getTime() >= earliest) slots.push(slot);
  }
  return slots;
}

/** Whether two moments fall on the same calendar day. */
export function isSameDay(a: Date, b: Date): boolean {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}

/**
 * Whether a time picked earlier can still be booked. The screen can
 * stay open for a long while; a slot that has slipped into the past,
 * or closer than the lead time, is asked for again.
 */
export function isScheduleStillValid(picked: Date | null, now: Date, leadMinutes: number): boolean {
  return picked !== null && picked.getTime() >= now.getTime() + leadMinutes * 60 * 1000;
}

import { describe, expect, it } from "vitest";
import { isSameDay, isScheduleStillValid, scheduleDays, scheduleSlots } from "./schedule";

// Local dates on purpose: the lists are built in the device's own time.
const at = (day: number, hour: number, minute = 0) => new Date(2026, 11, day, hour, minute);

describe("scheduleDays", () => {
  it("starts today and goes on day by day", () => {
    const days = scheduleDays(at(17, 20, 50), 7);
    expect(days).toHaveLength(7);
    expect(days[0]).toEqual(new Date(2026, 11, 17));
    expect(days[1]).toEqual(new Date(2026, 11, 18));
    expect(days[6]).toEqual(new Date(2026, 11, 23));
  });

  it("goes over the end of the month and of the year", () => {
    const days = scheduleDays(at(30, 9), 4);
    expect(days.map((day) => [day.getFullYear(), day.getMonth(), day.getDate()])).toEqual([
      [2026, 11, 30],
      [2026, 11, 31],
      [2027, 0, 1],
      [2027, 0, 2],
    ]);
  });
});

describe("scheduleSlots", () => {
  it("offers a full day from midnight, every half hour, for a day ahead", () => {
    const slots = scheduleSlots(new Date(2026, 11, 18), at(17, 20, 50), 30, 60);
    expect(slots).toHaveLength(48);
    expect(slots[0]).toEqual(at(18, 0, 0));
    expect(slots[1]).toEqual(at(18, 0, 30));
    expect(slots[47]).toEqual(at(18, 23, 30));
  });

  it("today, offers only what is far enough ahead", () => {
    const slots = scheduleSlots(new Date(2026, 11, 17), at(17, 20, 50), 30, 60);
    // 20:50 + 60 minutes = 21:50, so the first is 22:00.
    expect(slots[0]).toEqual(at(17, 22, 0));
    expect(slots.map((slot) => `${slot.getHours()}:${slot.getMinutes()}`)).toEqual(["22:0", "22:30", "23:0", "23:30"]);
  });

  it("a slot exactly at the lead time is still on offer", () => {
    const slots = scheduleSlots(new Date(2026, 11, 17), at(17, 20, 0), 30, 60);
    expect(slots[0]).toEqual(at(17, 21, 0));
  });

  it("late in the evening today has nothing left", () => {
    expect(scheduleSlots(new Date(2026, 11, 17), at(17, 23, 10), 30, 60)).toEqual([]);
  });

  it("a day that is over has nothing", () => {
    expect(scheduleSlots(new Date(2026, 11, 16), at(17, 9), 30, 60)).toEqual([]);
  });

  it("never lists a time of another day, and refuses a step of zero", () => {
    const slots = scheduleSlots(new Date(2026, 11, 18), at(17, 9), 45, 0);
    expect(slots.every((slot) => slot.getDate() === 18)).toBe(true);
    expect(scheduleSlots(new Date(2026, 11, 18), at(17, 9), 0, 0)).toEqual([]);
  });
});

describe("isSameDay", () => {
  it("compares the calendar day, not the moment", () => {
    expect(isSameDay(at(17, 0, 0), at(17, 23, 59))).toBe(true);
    expect(isSameDay(at(17, 23, 59), at(18, 0, 0))).toBe(false);
  });
});

describe("isScheduleStillValid", () => {
  it("nothing picked is not valid", () => {
    expect(isScheduleStillValid(null, at(17, 9), 60)).toBe(false);
  });

  it("a time far enough ahead is valid, one that slipped too close is not", () => {
    expect(isScheduleStillValid(at(17, 22, 0), at(17, 20, 50), 60)).toBe(true);
    expect(isScheduleStillValid(at(17, 22, 0), at(17, 21, 10), 60)).toBe(false);
    expect(isScheduleStillValid(at(17, 22, 0), at(17, 22, 30), 60)).toBe(false);
  });
});

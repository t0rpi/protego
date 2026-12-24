import { describe, expect, it } from "vitest";
import { endedToday, ENDED_MISSION_STATUSES, missionEndedAt, missionOutcome, startOfDayIn } from "./day";

describe("startOfDayIn", () => {
  it("is midnight on Romanian time, in winter (UTC+2)", () => {
    expect(startOfDayIn(new Date("2026-12-24T13:00:00Z")).toISOString()).toBe("2026-12-23T22:00:00.000Z");
  });

  it("is midnight on Romanian time, in summer (UTC+3)", () => {
    expect(startOfDayIn(new Date("2026-07-10T10:00:00Z")).toISOString()).toBe("2026-07-09T21:00:00.000Z");
  });

  it("belongs to the new day from the first minute past midnight", () => {
    expect(startOfDayIn(new Date("2026-12-23T22:01:00Z")).toISOString()).toBe("2026-12-23T22:00:00.000Z");
    expect(startOfDayIn(new Date("2026-12-23T21:59:00Z")).toISOString()).toBe("2026-12-22T22:00:00.000Z");
  });

  it("starts the day the clocks go forward with the winter offset", () => {
    // 29 March 2026: 03:00 becomes 04:00. At noon UTC it is 15:00 (UTC+3); midnight was at UTC+2.
    expect(startOfDayIn(new Date("2026-03-29T12:00:00Z")).toISOString()).toBe("2026-03-28T22:00:00.000Z");
  });

  it("starts the day the clocks go back with the summer offset", () => {
    // 25 October 2026: 04:00 becomes 03:00. At noon UTC it is 14:00 (UTC+2); midnight was at UTC+3.
    expect(startOfDayIn(new Date("2026-10-25T12:00:00Z")).toISOString()).toBe("2026-10-24T21:00:00.000Z");
  });

  it("takes another zone when asked", () => {
    expect(startOfDayIn(new Date("2026-12-24T13:00:00Z"), "UTC").toISOString()).toBe("2026-12-24T00:00:00.000Z");
  });
});

describe("missionEndedAt", () => {
  it("is the completion of a finished mission", () => {
    expect(
      missionEndedAt({ status: "done", completed_at: "2026-12-24T09:10:00Z", updated_at: "2026-12-24T09:30:00Z" })?.toISOString()
    ).toBe("2026-12-24T09:10:00.000Z");
  });

  it("is the last change of a cancelled one", () => {
    expect(
      missionEndedAt({ status: "cancelled_client", completed_at: null, updated_at: "2026-12-24T08:00:00Z" })?.toISOString()
    ).toBe("2026-12-24T08:00:00.000Z");
  });

  it("is nothing for a mission still open, or with no time on its row", () => {
    expect(missionEndedAt({ status: "active", completed_at: null, updated_at: "2026-12-24T08:00:00Z" })).toBeNull();
    expect(missionEndedAt({ status: "done", completed_at: null, updated_at: null })).toBeNull();
    expect(missionEndedAt({ status: "done", completed_at: "not a date", updated_at: null })).toBeNull();
  });

  it("knows every status a mission does not leave", () => {
    for (const status of ENDED_MISSION_STATUSES) {
      expect(missionEndedAt({ status, completed_at: null, updated_at: "2026-12-24T08:00:00Z" })).not.toBeNull();
    }
  });
});

describe("endedToday", () => {
  const now = new Date("2026-12-24T13:00:00Z"); // 15:00 in Romania
  const row = (id: string, status: string, completed_at: string | null, updated_at: string | null) => ({
    id,
    status,
    completed_at,
    updated_at,
  });

  it("keeps what ended since midnight, the latest first", () => {
    const rows = endedToday(
      [
        row("morning", "done", "2026-12-24T07:00:00Z", "2026-12-24T07:05:00Z"),
        row("noon", "cancelled_client", null, "2026-12-24T10:00:00Z"),
        row("just-after-midnight", "done", "2026-12-23T22:05:00Z", "2026-12-23T22:05:00Z"),
      ],
      now
    );
    expect(rows.map((r) => r.id)).toEqual(["noon", "morning", "just-after-midnight"]);
    expect(rows[0]?.endedAt.toISOString()).toBe("2026-12-24T10:00:00.000Z");
  });

  it("leaves out yesterday, even when the row was touched today", () => {
    const rows = endedToday(
      [
        row("yesterday-evening", "done", "2026-12-23T21:30:00Z", "2026-12-24T08:00:00Z"),
        row("yesterday-cancelled", "cancelled_dispatcher", null, "2026-12-23T20:00:00Z"),
      ],
      now
    );
    expect(rows).toEqual([]);
  });

  it("leaves out missions that are still open", () => {
    expect(endedToday([row("open", "active", null, "2026-12-24T12:00:00Z")], now)).toEqual([]);
  });

  it("leaves out a row stamped later than the clock", () => {
    expect(endedToday([row("ahead", "done", "2026-12-24T13:30:00Z", null)], now)).toEqual([]);
  });
});

describe("missionOutcome", () => {
  it("says how each ended mission ended", () => {
    expect(missionOutcome("done", null)).toBe("done");
    expect(missionOutcome("cancelled_client", null)).toBe("cancelled_client");
    expect(missionOutcome("cancelled_agent", null)).toBe("cancelled_agent");
    expect(missionOutcome("no_agent_available", null)).toBe("no_agent");
  });

  it("tells a mission closed on the company from one closed on the client", () => {
    expect(missionOutcome("cancelled_dispatcher", "company")).toBe("closed_company");
    expect(missionOutcome("cancelled_dispatcher", "client")).toBe("closed_client");
    expect(missionOutcome("cancelled_dispatcher", null)).toBe("closed");
  });

  it("has nothing to say of a mission still open", () => {
    expect(missionOutcome("active", null)).toBeNull();
    expect(missionOutcome("confirmed", "client")).toBeNull();
  });
});

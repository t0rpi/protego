import { describe, expect, it } from "vitest";
import { MISSION_STATUSES } from "./status";
import { clientCanRaiseSos, dispatchCallUrl, missionWaitSteps, sosPositionToSend } from "./live-mission";

describe("missionWaitSteps", () => {
  it("says the offer is being sent while the server says none has gone out", () => {
    expect(missionWaitSteps("confirmed", false)).toEqual([
      { key: "received", state: "done" },
      { key: "sending", state: "now" },
      { key: "agent_confirmed", state: "next" },
    ]);
  });

  it("says the offer has gone out once the server says so, and waits for an answer", () => {
    expect(missionWaitSteps("confirmed", true)).toEqual([
      { key: "received", state: "done" },
      { key: "offer_sent", state: "done" },
      { key: "waiting_answer", state: "now" },
    ]);
  });

  it("claims nothing about the offer when the server could not be asked", () => {
    const steps = missionWaitSteps("confirmed", null);
    expect(steps.map((step) => step.key)).toEqual(["received", "searching", "agent_confirmed"]);
    expect(steps.map((step) => step.state)).toEqual(["done", "now", "next"]);
  });

  it("has everything done once an agent accepted, whatever was known before", () => {
    for (const offerSent of [true, false, null]) {
      expect(missionWaitSteps("assigned", offerSent).every((step) => step.state === "done")).toBe(true);
      expect(missionWaitSteps("assigned", offerSent).at(-1)?.key).toBe("agent_confirmed");
    }
  });

  it("always has three steps and at most one in progress", () => {
    for (const status of ["confirmed", "assigned"]) {
      for (const offerSent of [true, false, null]) {
        const steps = missionWaitSteps(status, offerSent);
        expect(steps).toHaveLength(3);
        expect(steps.filter((step) => step.state === "now").length).toBeLessThanOrEqual(1);
      }
    }
  });
});

describe("clientCanRaiseSos", () => {
  it("gives the client the button from the agent's departure to the end of protection, and only then", () => {
    const allowed = MISSION_STATUSES.filter((status) => clientCanRaiseSos(status));
    expect(allowed).toEqual(["enroute", "arrived", "active"]);
  });
});

describe("sosPositionToSend", () => {
  const own = { lat: 47.06, lng: 21.93 };
  const agent = { lat: 47.01, lng: 21.9 };

  it("sends the client's own position whenever the phone gave one", () => {
    for (const status of ["enroute", "arrived", "active"]) {
      expect(sosPositionToSend({ status, own, agent })).toEqual({ ...own, source: "own" });
    }
  });

  it("falls back to the agent's position only while they are together", () => {
    expect(sosPositionToSend({ status: "active", own: null, agent })).toEqual({ ...agent, source: "agent" });
  });

  it("sends no position rather than the agent's before they have met", () => {
    expect(sosPositionToSend({ status: "enroute", own: null, agent })).toBeNull();
    expect(sosPositionToSend({ status: "arrived", own: null, agent })).toBeNull();
  });

  it("sends nothing when nothing is known", () => {
    expect(sosPositionToSend({ status: "active", own: null, agent: null })).toBeNull();
  });

  it("refuses a position that is not one", () => {
    expect(sosPositionToSend({ status: "active", own: { lat: Number.NaN, lng: 21 }, agent: null })).toBeNull();
    expect(sosPositionToSend({ status: "active", own: { lat: 147, lng: 21 }, agent })).toEqual({
      ...agent,
      source: "agent",
    });
  });
});

describe("dispatchCallUrl", () => {
  it("dials a number in international form", () => {
    expect(dispatchCallUrl("+40259123456")).toBe("tel:+40259123456");
  });

  it("gives no link without a usable number, so no button is shown", () => {
    for (const phone of [null, undefined, "", "0259123456", "+40 259 123 456", "+0401234567", "+40259", "tel:+40259123456", "+40259123456;ext=1"]) {
      expect(dispatchCallUrl(phone)).toBeNull();
    }
  });
});

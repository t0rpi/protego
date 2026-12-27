import { describe, expect, it } from "vitest";
import { notificationOpenMoment, notificationTarget } from "./open-target";

const MISSION = "11111111-1111-4111-8111-111111111111";
const OFFER = "22222222-2222-4222-8222-222222222222";

describe("notificationTarget", () => {
  it("opens the offer for a new offer", () => {
    expect(
      notificationTarget({ event: "offer_received", mission_id: MISSION, offer_id: OFFER })
    ).toBe(`/agent/offer/${OFFER}`);
  });

  it("still opens the offer for a push sent before the event travelled with it", () => {
    expect(notificationTarget({ offer_id: OFFER })).toBe(`/agent/offer/${OFFER}`);
  });

  it("opens the client's mission for what a client is told about", () => {
    for (const event of [
      "mission_confirmed",
      "agent_arrived",
      "mission_completed",
      "sos_acknowledged",
    ]) {
      expect(notificationTarget({ event, mission_id: MISSION })).toBe(`/mission/${MISSION}`);
    }
  });

  it("opens Shield for an alert taken over outside a mission", () => {
    expect(notificationTarget({ event: "sos_acknowledged" })).toBe("/shield");
  });

  it("opens the agent's mission for a changed destination", () => {
    expect(notificationTarget({ event: "destination_changed", mission_id: MISSION })).toBe(
      `/agent/mission/${MISSION}`
    );
  });

  it("leads nowhere without what it needs", () => {
    expect(notificationTarget({ event: "mission_confirmed" })).toBeNull();
    expect(notificationTarget({ event: "destination_changed" })).toBeNull();
    expect(notificationTarget({ mission_id: MISSION })).toBeNull();
  });

  it("leads nowhere for what it does not know", () => {
    expect(notificationTarget(null)).toBeNull();
    expect(notificationTarget(undefined)).toBeNull();
    expect(notificationTarget("offer")).toBeNull();
    expect(notificationTarget({})).toBeNull();
    expect(notificationTarget({ event: "wwm_check_in_overdue", mission_id: MISSION })).toBeNull();
    expect(notificationTarget({ event: "something_new", mission_id: MISSION })).toBeNull();
  });

  it("lets only an id into an address", () => {
    expect(
      notificationTarget({ event: "mission_confirmed", mission_id: "../../profile" })
    ).toBeNull();
    expect(notificationTarget({ offer_id: "o-1" })).toBeNull();
    expect(notificationTarget({ offer_id: `${OFFER}/../x` })).toBeNull();
    expect(notificationTarget({ event: "agent_arrived", mission_id: 42 })).toBeNull();
    expect(notificationTarget({ event: "agent_arrived", mission_id: MISSION.toUpperCase() })).toBe(
      `/mission/${MISSION}`
    );
  });

  it("an offer's id with another event is not an offer", () => {
    expect(notificationTarget({ event: "mission_confirmed", offer_id: OFFER })).toBeNull();
    expect(
      notificationTarget({ event: "mission_confirmed", offer_id: OFFER, mission_id: MISSION })
    ).toBe(`/mission/${MISSION}`);
  });

  it("in the agents' app only the agent's screens open", () => {
    expect(notificationTarget({ event: "offer_received", offer_id: OFFER }, "agent")).toBe(
      `/agent/offer/${OFFER}`
    );
    expect(notificationTarget({ event: "destination_changed", mission_id: MISSION }, "agent")).toBe(
      `/agent/mission/${MISSION}`
    );
    expect(notificationTarget({ event: "agent_arrived", mission_id: MISSION }, "agent")).toBeNull();
    expect(notificationTarget({ event: "sos_acknowledged" }, "agent")).toBeNull();
  });

  it("in the clients' app only the client's screens open", () => {
    expect(notificationTarget({ event: "agent_arrived", mission_id: MISSION }, "client")).toBe(
      `/mission/${MISSION}`
    );
    expect(notificationTarget({ event: "offer_received", offer_id: OFFER }, "client")).toBeNull();
    expect(notificationTarget({ offer_id: OFFER }, "client")).toBeNull();
    expect(
      notificationTarget({ event: "destination_changed", mission_id: MISSION }, "client")
    ).toBeNull();
  });
});

describe("notificationOpenMoment", () => {
  it("waits while the app is starting", () => {
    expect(notificationOpenMoment({ starting: true, signedIn: false, doorOpen: false })).toBe(
      "wait"
    );
    expect(notificationOpenMoment({ starting: true, signedIn: true, doorOpen: true })).toBe("wait");
  });

  it("goes when someone is signed in and the door is open", () => {
    expect(notificationOpenMoment({ starting: false, signedIn: true, doorOpen: true })).toBe("go");
  });

  it("drops the tap when nobody is signed in, or at the wrong door", () => {
    expect(notificationOpenMoment({ starting: false, signedIn: false, doorOpen: true })).toBe(
      "drop"
    );
    expect(notificationOpenMoment({ starting: false, signedIn: true, doorOpen: false })).toBe(
      "drop"
    );
  });
});

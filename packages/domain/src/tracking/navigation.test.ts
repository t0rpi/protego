import { describe, expect, it } from "vitest";
import { agentNavigationLeg, navigationLinks } from "./navigation";

describe("agentNavigationLeg", () => {
  const base = { hasDestination: true, returnStarted: false };

  it("leads to the client until the agent has arrived", () => {
    expect(agentNavigationLeg({ ...base, status: "assigned" })).toBe("pickup");
    expect(agentNavigationLeg({ ...base, status: "enroute" })).toBe("pickup");
  });

  it("leads nowhere while the agent is with the client and protection has not started", () => {
    expect(agentNavigationLeg({ ...base, status: "arrived" })).toBeNull();
  });

  it("leads to the destination during protection, when there is one", () => {
    expect(agentNavigationLeg({ ...base, status: "active" })).toBe("destination");
    expect(agentNavigationLeg({ status: "active", hasDestination: false, returnStarted: false })).toBeNull();
  });

  it("leads back to the pickup address once the way back has started", () => {
    expect(agentNavigationLeg({ status: "active", hasDestination: true, returnStarted: true })).toBe("return");
  });

  it("leads nowhere before acceptance is confirmed or after the mission is over", () => {
    for (const status of ["pending_review", "confirmed", "done", "cancelled_client", "cancelled_dispatcher", ""]) {
      expect(agentNavigationLeg({ ...base, status })).toBeNull();
    }
  });
});

describe("navigationLinks", () => {
  it("uses the point when it is known, in both apps' own link formats", () => {
    const links = navigationLinks({ point: { lat: 47.0722, lng: 21.9211 }, address: "Piața Unirii 1, Oradea" });
    expect(links).toEqual({
      googleMaps: "https://www.google.com/maps/dir/?api=1&destination=47.072200%2C21.921100",
      waze: "https://waze.com/ul?ll=47.072200%2C21.921100&navigate=yes",
    });
  });

  it("falls back to the address text when the point is not known", () => {
    const links = navigationLinks({ point: null, address: "  Strada Republicii 10, Oradea " });
    expect(links).toEqual({
      googleMaps: "https://www.google.com/maps/dir/?api=1&destination=Strada%20Republicii%2010%2C%20Oradea",
      waze: "https://waze.com/ul?q=Strada%20Republicii%2010%2C%20Oradea&navigate=yes",
    });
  });

  it("carries the place and nothing else", () => {
    const links = navigationLinks({ point: { lat: 47.05, lng: 21.93 } });
    const google = new URL(links!.googleMaps);
    expect([...google.searchParams.keys()].sort()).toEqual(["api", "destination"]);
    const waze = new URL(links!.waze);
    expect([...waze.searchParams.keys()].sort()).toEqual(["ll", "navigate"]);
  });

  it("gives nothing when there is nowhere to go", () => {
    expect(navigationLinks({})).toBeNull();
    expect(navigationLinks({ point: null, address: "   " })).toBeNull();
    expect(navigationLinks({ point: { lat: Number.NaN, lng: 21.9 }, address: null })).toBeNull();
  });
});

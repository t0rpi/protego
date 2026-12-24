import { describe, expect, it } from "vitest";
import {
  agentAtTheWheel,
  drivingLicenceEntryProblem,
  DRIVING_LICENCE_WARN_DAYS,
  drivingLicenceDaysLeft,
  drivingLicenceExpiresSoon,
  drivingLicenceState,
  isDrivingLicenceRefusal,
  isLicenceExpiredRefusal,
  isTeamNeedsDriverRefusal,
  mayBeOfferedMission,
  whoDrives,
} from "./driving";

describe("whoDrives", () => {
  it("is the agent with a PROTEGO vehicle, whatever else is said", () => {
    expect(whoDrives("protego_vehicle", false)).toBe("agent");
    expect(whoDrives("protego_vehicle", true)).toBe("agent");
  });

  it("is the agent with the client's car unless the client drives", () => {
    expect(whoDrives("client_vehicle", false)).toBe("agent");
    expect(whoDrives("client_vehicle", null)).toBe("agent");
    expect(whoDrives("client_vehicle", true)).toBe("client");
  });

  it("is nobody on foot or when the way of travelling is unknown", () => {
    expect(whoDrives("on_foot", false)).toBe("nobody");
    expect(whoDrives(null, true)).toBe("nobody");
    expect(whoDrives(undefined, undefined)).toBe("nobody");
  });
});

describe("drivingLicenceState", () => {
  it("has none without a date", () => {
    expect(drivingLicenceState(null, "2026-12-23")).toBe("none");
    expect(drivingLicenceState("", "2026-12-23")).toBe("none");
  });

  it("is valid through its last day and expired the day after", () => {
    expect(drivingLicenceState("2026-12-23", "2026-12-23")).toBe("valid");
    expect(drivingLicenceState("2031-05-01", "2026-12-23")).toBe("valid");
    expect(drivingLicenceState("2026-12-22", "2026-12-23")).toBe("expired");
  });
});

describe("drivingLicenceEntryProblem", () => {
  it("asks for a whole date", () => {
    expect(drivingLicenceEntryProblem("", "2026-12-23")).toBe("missing");
    expect(drivingLicenceEntryProblem("23.12.2030", "2026-12-23")).toBe("missing");
  });

  it("refuses a date that has passed and accepts today", () => {
    expect(drivingLicenceEntryProblem("2026-12-22", "2026-12-23")).toBe("expired");
    expect(drivingLicenceEntryProblem("2026-12-23", "2026-12-23")).toBeNull();
    expect(drivingLicenceEntryProblem(" 2030-01-31 ", "2026-12-23")).toBeNull();
  });
});

describe("mayBeOfferedMission", () => {
  const noLicence = { agentCanDrive: false };

  it("keeps a mission where the agent drives alone for agents who drive", () => {
    expect(mayBeOfferedMission({ mobility: "protego_vehicle", clientDrives: false, agentCount: 1, ...noLicence })).toBe(false);
    expect(mayBeOfferedMission({ mobility: "client_vehicle", clientDrives: false, agentCount: 1, ...noLicence })).toBe(false);
    expect(
      mayBeOfferedMission({ mobility: "protego_vehicle", clientDrives: false, agentCount: 1, agentCanDrive: true })
    ).toBe(true);
  });

  it("offers everyone missions on foot and missions where the client drives", () => {
    expect(mayBeOfferedMission({ mobility: "on_foot", clientDrives: false, agentCount: 1, ...noLicence })).toBe(true);
    expect(mayBeOfferedMission({ mobility: "client_vehicle", clientDrives: true, agentCount: 1, ...noLicence })).toBe(true);
  });

  it("offers everyone a place on a team", () => {
    expect(mayBeOfferedMission({ mobility: "protego_vehicle", clientDrives: false, agentCount: 2, ...noLicence })).toBe(true);
  });

  it("treats an unknown team size as one agent", () => {
    expect(mayBeOfferedMission({ mobility: "protego_vehicle", clientDrives: false, agentCount: null, ...noLicence })).toBe(false);
  });
});

describe("the server's refusals", () => {
  it("are recognised by code or by name", () => {
    expect(isDrivingLicenceRefusal({ code: "PT010", message: "x" })).toBe(true);
    expect(isDrivingLicenceRefusal({ code: "P0001", message: "no_driving_licence: agent has none" })).toBe(true);
    expect(isTeamNeedsDriverRefusal({ code: "PT011", message: "x" })).toBe(true);
    expect(isTeamNeedsDriverRefusal({ message: "team_needs_driver: the last place" })).toBe(true);
    expect(isLicenceExpiredRefusal({ code: "PT012" })).toBe(true);
    expect(isLicenceExpiredRefusal({ message: "licence_expired: a driving licence" })).toBe(true);
  });

  it("are not seen in other errors or in none", () => {
    expect(isDrivingLicenceRefusal(null)).toBe(false);
    expect(isDrivingLicenceRefusal({ code: "PT004", message: "no_verified_certificate" })).toBe(false);
    expect(isTeamNeedsDriverRefusal({ code: "PT003", message: "offer_taken" })).toBe(false);
    expect(isLicenceExpiredRefusal(undefined)).toBe(false);
  });
});

describe("agentAtTheWheel", () => {
  it("says nothing on foot", () => {
    expect(agentAtTheWheel({ mobility: "on_foot", clientDrives: false, agentCount: 1, agentCanDrive: true })).toBeNull();
  });

  it("names the client when the client drives their own car", () => {
    expect(agentAtTheWheel({ mobility: "client_vehicle", clientDrives: true, agentCount: 1, agentCanDrive: false })).toBe("client");
    expect(agentAtTheWheel({ mobility: "client_vehicle", clientDrives: true, agentCount: 2, agentCanDrive: true })).toBe("client");
  });

  it("names the agent who goes alone", () => {
    expect(agentAtTheWheel({ mobility: "protego_vehicle", clientDrives: false, agentCount: 1, agentCanDrive: true })).toBe("you");
    expect(agentAtTheWheel({ mobility: "client_vehicle", clientDrives: false, agentCount: 1, agentCanDrive: true })).toBe("you");
  });

  it("on a team, tells an agent with a licence it may be them, and one without that a teammate drives", () => {
    expect(agentAtTheWheel({ mobility: "protego_vehicle", clientDrives: false, agentCount: 2, agentCanDrive: true })).toBe(
      "you_or_teammate"
    );
    expect(agentAtTheWheel({ mobility: "protego_vehicle", clientDrives: false, agentCount: 2, agentCanDrive: false })).toBe(
      "teammate"
    );
  });
});

describe("drivingLicenceDaysLeft", () => {
  it("counts whole days to the last day the licence is valid", () => {
    expect(drivingLicenceDaysLeft("2026-12-24", "2026-12-24")).toBe(0);
    expect(drivingLicenceDaysLeft("2026-12-25", "2026-12-24")).toBe(1);
    expect(drivingLicenceDaysLeft("2027-01-23", "2026-12-24")).toBe(30);
    expect(drivingLicenceDaysLeft("2031-05-01", "2026-12-24")).toBe(1589);
  });

  it("is not thrown off by the days the clocks change", () => {
    expect(drivingLicenceDaysLeft("2026-03-30", "2026-03-28")).toBe(2);
    expect(drivingLicenceDaysLeft("2026-10-26", "2026-10-24")).toBe(2);
  });

  it("says nothing without a date, for one that has passed, or for one that is not a date", () => {
    expect(drivingLicenceDaysLeft(null, "2026-12-24")).toBeNull();
    expect(drivingLicenceDaysLeft(undefined, "2026-12-24")).toBeNull();
    expect(drivingLicenceDaysLeft("2026-12-23", "2026-12-24")).toBeNull();
    expect(drivingLicenceDaysLeft("soon", "2026-12-24")).toBeNull();
  });
});

describe("drivingLicenceExpiresSoon", () => {
  it("points a licence out in its last thirty days, the last day included", () => {
    expect(DRIVING_LICENCE_WARN_DAYS).toBe(30);
    expect(drivingLicenceExpiresSoon("2026-12-24", "2026-12-24")).toBe(true);
    expect(drivingLicenceExpiresSoon("2027-01-23", "2026-12-24")).toBe(true);
    expect(drivingLicenceExpiresSoon("2027-01-24", "2026-12-24")).toBe(false);
  });

  it("leaves alone a licence with years ahead, one already expired and one never recorded", () => {
    expect(drivingLicenceExpiresSoon("2031-05-01", "2026-12-24")).toBe(false);
    expect(drivingLicenceExpiresSoon("2026-12-01", "2026-12-24")).toBe(false);
    expect(drivingLicenceExpiresSoon(null, "2026-12-24")).toBe(false);
  });
});

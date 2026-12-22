import { describe, expect, it } from "vitest";
import { agentTeamRole, isNotTeamLeadRefusal, isTeamMission, teamProgress } from "./team";

describe("isTeamMission", () => {
  it("is a team from two agents up", () => {
    expect(isTeamMission(1)).toBe(false);
    expect(isTeamMission(2)).toBe(true);
    expect(isTeamMission(3)).toBe(true);
  });
  it("treats a missing or odd number as one agent", () => {
    expect(isTeamMission(null)).toBe(false);
    expect(isTeamMission(undefined)).toBe(false);
    expect(isTeamMission(Number.NaN)).toBe(false);
  });
});

describe("teamProgress", () => {
  it("counts who is still to be found", () => {
    expect(teamProgress(3, 1)).toEqual({ needed: 3, accepted: 1, missing: 2, complete: false });
    expect(teamProgress(2, 2)).toEqual({ needed: 2, accepted: 2, missing: 0, complete: true });
  });
  it("starts from nobody", () => {
    expect(teamProgress(2, null)).toEqual({ needed: 2, accepted: 0, missing: 2, complete: false });
  });
  it("never shows more agents than were asked for", () => {
    expect(teamProgress(2, 5)).toEqual({ needed: 2, accepted: 2, missing: 0, complete: true });
  });
  it("a mission without a team needs its one agent", () => {
    expect(teamProgress(null, 0)).toEqual({ needed: 1, accepted: 0, missing: 1, complete: false });
    expect(teamProgress(0, 1)).toEqual({ needed: 1, accepted: 1, missing: 0, complete: true });
  });
});

describe("agentTeamRole", () => {
  it("waits while the team is filling, whoever accepted first", () => {
    expect(agentTeamRole({ missionStatus: "confirmed", agentCount: 2, isLead: true })).toBe("waiting");
    expect(agentTeamRole({ missionStatus: "confirmed", agentCount: 3, isLead: false })).toBe("waiting");
  });
  it("the one agent of a mission without a team leads it", () => {
    expect(agentTeamRole({ missionStatus: "assigned", agentCount: 1, isLead: null })).toBe("lead");
    expect(agentTeamRole({ missionStatus: "active", agentCount: null, isLead: false })).toBe("lead");
  });
  it("in a team, the first to accept leads and the others follow", () => {
    expect(agentTeamRole({ missionStatus: "assigned", agentCount: 2, isLead: true })).toBe("lead");
    expect(agentTeamRole({ missionStatus: "enroute", agentCount: 2, isLead: false })).toBe("member");
    expect(agentTeamRole({ missionStatus: "active", agentCount: 3, isLead: null })).toBe("member");
  });
});

describe("isNotTeamLeadRefusal", () => {
  it("knows the server's refusal by its code or its text", () => {
    expect(isNotTeamLeadRefusal({ code: "PT009", message: "x" })).toBe(true);
    expect(isNotTeamLeadRefusal({ code: "P0001", message: "not_team_lead: the team lead ends the mission" })).toBe(true);
  });
  it("is not fooled by other errors", () => {
    expect(isNotTeamLeadRefusal({ code: "PT003", message: "offer_taken" })).toBe(false);
    expect(isNotTeamLeadRefusal(null)).toBe(false);
  });
});

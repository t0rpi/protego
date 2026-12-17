import { describe, expect, it } from "vitest";
import { MISSION_STATUSES } from "./status";
import { agentStillToMeet, assignedAgentFacts, showsAssignedAgent, waitOutcome } from "./assigned-agent";

describe("showsAssignedAgent", () => {
  it("shows the agent from acceptance to the end of a mission that took place", () => {
    const shown = MISSION_STATUSES.filter((status) => showsAssignedAgent(status));
    expect(shown).toEqual(["assigned", "enroute", "arrived", "active", "done"]);
  });

  it("shows nobody for a status it does not know", () => {
    expect(showsAssignedAgent("something_new")).toBe(false);
  });
});

describe("agentStillToMeet", () => {
  it("reminds the client how to check the agent only until they meet", () => {
    const reminded = MISSION_STATUSES.filter((status) => agentStillToMeet(status));
    expect(reminded).toEqual(["assigned", "enroute", "arrived"]);
  });
});

describe("waitOutcome", () => {
  it("keeps waiting until an agent accepts", () => {
    for (const status of ["draft", "quoted", "review", "confirmed"]) {
      expect(waitOutcome(status)).toBe("waiting");
    }
  });

  it("gives way to the mission screen once an agent accepted, however far the mission got", () => {
    for (const status of ["assigned", "enroute", "arrived", "active", "done"]) {
      expect(waitOutcome(status)).toBe("agent");
    }
  });

  it("gives way to the mission screen when the mission was called off", () => {
    for (const status of ["cancelled_client", "cancelled_agent", "cancelled_dispatcher", "no_agent_available"]) {
      expect(waitOutcome(status)).toBe("called_off");
    }
  });

  it("decides for every status the mission can have", () => {
    for (const status of MISSION_STATUSES) {
      expect(["waiting", "agent", "called_off"]).toContain(waitOutcome(status));
    }
  });

  it("waits on a missing or unknown status instead of jumping", () => {
    expect(waitOutcome(null)).toBe("waiting");
    expect(waitOutcome(undefined)).toBe("waiting");
    expect(waitOutcome("")).toBe("waiting");
    expect(waitOutcome("something_new")).toBe("waiting");
  });
});

describe("assignedAgentFacts", () => {
  it("keeps a name, a rating and a count that make sense", () => {
    expect(assignedAgentFacts({ name: " Ion Popescu ", rating: 4.84, missionsDone: 12 })).toEqual({
      name: "Ion Popescu",
      rating: 4.8,
      missionsDone: 12,
      certificate: null,
    });
  });

  it("reads figures the server sent as text", () => {
    expect(assignedAgentFacts({ name: "Ion", rating: "4.5", missionsDone: "3" })).toEqual({
      name: "Ion",
      rating: 4.5,
      missionsDone: 3,
      certificate: null,
    });
  });

  it("leaves out what a new agent does not have, rather than showing zero", () => {
    expect(assignedAgentFacts({ name: "Ion", rating: null, missionsDone: 0 })).toEqual({
      name: "Ion",
      rating: null,
      missionsDone: null,
      certificate: null,
    });
  });

  it("leaves out a rating outside 1 to 5 and a count that is not a number", () => {
    expect(assignedAgentFacts({ name: "Ion", rating: 0, missionsDone: "many" })).toEqual({
      name: "Ion",
      rating: null,
      missionsDone: null,
      certificate: null,
    });
    expect(assignedAgentFacts({ name: "Ion", rating: 7, missionsDone: -2 }).rating).toBeNull();
  });

  it("has no name to show when it is empty or missing", () => {
    expect(assignedAgentFacts({ name: "   ", rating: null, missionsDone: null }).name).toBeNull();
    expect(assignedAgentFacts({ name: undefined, rating: undefined, missionsDone: undefined })).toEqual({
      name: null,
      rating: null,
      missionsDone: null,
      certificate: null,
    });
  });

  it("carries the verified certificate when the server sends one", () => {
    expect(
      assignedAgentFacts({
        name: "Ion",
        rating: null,
        missionsDone: null,
        certificateSeries: " AB ",
        certificateNumber: "123456",
      }).certificate
    ).toEqual({ series: "AB", number: "123456" });
  });

  it("carries no certificate when the server sends half of one or none", () => {
    expect(
      assignedAgentFacts({ name: "Ion", rating: null, missionsDone: null, certificateSeries: "AB", certificateNumber: null })
        .certificate
    ).toBeNull();
    expect(
      assignedAgentFacts({ name: "Ion", rating: null, missionsDone: null, certificateSeries: null, certificateNumber: null })
        .certificate
    ).toBeNull();
  });
});

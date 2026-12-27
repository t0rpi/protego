import { describe, expect, it } from "vitest";
import {
  agentApplicationProblemKey,
  agentApplicationState,
  agentApprovalMissing,
} from "./application";

describe("agentApplicationState", () => {
  it("an agent is an agent, whatever the row says", () => {
    expect(agentApplicationState("agent", null)).toBe("agent");
    expect(
      agentApplicationState("agent", { status: "active", applied_at: "x", declined_at: null })
    ).toBe("agent");
  });

  it("no row is nothing sent", () => {
    expect(agentApplicationState("client", null)).toBe("none");
    expect(agentApplicationState(undefined, undefined)).toBe("none");
  });

  it("a row in review waits, or was declined", () => {
    expect(
      agentApplicationState("client", { status: "in_review", applied_at: "x", declined_at: null })
    ).toBe("waiting");
    expect(
      agentApplicationState("client", { status: "in_review", applied_at: "x", declined_at: "y" })
    ).toBe("declined");
  });

  it("any other row on an ordinary account is left with the office", () => {
    expect(
      agentApplicationState("client", { status: "approved", applied_at: "x", declined_at: null })
    ).toBe("waiting");
    expect(
      agentApplicationState("client", { status: "blocked", applied_at: null, declined_at: "y" })
    ).toBe("waiting");
  });
});

describe("agentApplicationProblemKey", () => {
  it("has words for each refusal and one for the rest", () => {
    const keys = ["no_name", "bad_phone", "note_too_long", "already_applied", "not_client"].map(
      agentApplicationProblemKey
    );
    expect(new Set(keys).size).toBe(5);
    expect(keys.every((key) => key.startsWith("agentApply.problem"))).toBe(true);
    expect(agentApplicationProblemKey("something else")).toBe("agentApply.problemRetry");
    expect(agentApplicationProblemKey(null)).toBe("agentApply.problemRetry");
  });
});

describe("agentApprovalMissing", () => {
  it("is empty when everything is on record", () => {
    expect(
      agentApprovalMissing({ hasName: true, certificateVerified: true, hasPhone: true })
    ).toEqual([]);
  });

  it("names what is missing, in the order the office does it", () => {
    expect(
      agentApprovalMissing({ hasName: false, certificateVerified: false, hasPhone: false })
    ).toEqual(["name", "certificate", "phone"]);
    expect(
      agentApprovalMissing({ hasName: true, certificateVerified: false, hasPhone: true })
    ).toEqual(["certificate"]);
  });
});

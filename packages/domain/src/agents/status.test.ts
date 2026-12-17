import { describe, expect, it } from "vitest";
import { canTransitionAgentStatus, isAgentEligibleForOffers, isAgentEligibleToStartMission } from "./status";

describe("canTransitionAgentStatus", () => {
  it("allows the onboarding happy path, in order", () => {
    expect(canTransitionAgentStatus("in_review", "approved")).toBe(true);
    expect(canTransitionAgentStatus("approved", "active")).toBe(true);
  });

  it("never allows skipping straight to active", () => {
    expect(canTransitionAgentStatus("in_review", "active")).toBe(false);
  });

  it("allows blocked from any working state, and reinstatement only to approved", () => {
    expect(canTransitionAgentStatus("active", "blocked")).toBe(true);
    expect(canTransitionAgentStatus("blocked", "approved")).toBe(true);
    expect(canTransitionAgentStatus("blocked", "active")).toBe(false);
  });
});

describe("isAgentEligibleForOffers", () => {
  const ready = { status: "active", isAvailable: true, hasExpiredDocument: false, hasVerifiedCertificate: true } as const;

  it("requires active + available + no expired document + a verified certificate, all four", () => {
    expect(isAgentEligibleForOffers(ready)).toBe(true);
    expect(isAgentEligibleForOffers({ ...ready, status: "approved" })).toBe(false);
    expect(isAgentEligibleForOffers({ ...ready, isAvailable: false })).toBe(false);
    expect(isAgentEligibleForOffers({ ...ready, hasExpiredDocument: true })).toBe(false);
    expect(isAgentEligibleForOffers({ ...ready, hasVerifiedCertificate: false })).toBe(false);
  });
});

describe("isAgentEligibleToStartMission", () => {
  it("blocks on an expired document or on a certificate that is not verified", () => {
    expect(isAgentEligibleToStartMission({ hasExpiredDocument: false, hasVerifiedCertificate: true })).toBe(true);
    expect(isAgentEligibleToStartMission({ hasExpiredDocument: true, hasVerifiedCertificate: true })).toBe(false);
    expect(isAgentEligibleToStartMission({ hasExpiredDocument: false, hasVerifiedCertificate: false })).toBe(false);
  });
});

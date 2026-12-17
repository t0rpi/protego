/**
 * "Who is coming": what the client is told about the agent once one has
 * accepted the mission.
 *
 * Before this the client only saw a status ("agent confirmed", "on the
 * way"); nothing said who the agent was, and the screen shown after
 * payment stayed on "looking for an agent" until the client tapped
 * through (founder, live test of 2026-12-10). Knowing who to expect is
 * part of the safety check at the door, next to the mission code.
 */

import { verifiedCertificate, type VerifiedCertificate } from "../agents/certificate";

/** Statuses in which an agent has accepted and the mission was not cancelled. */
const WITH_AGENT = ["assigned", "enroute", "arrived", "active", "done"];

/** Statuses in which the mission ended without being carried out. */
const CALLED_OFF = ["cancelled_client", "cancelled_agent", "cancelled_dispatcher", "no_agent_available"];

/** Statuses in which the agent is expected at the door and has to be checked. */
const BEFORE_MEETING = ["assigned", "enroute", "arrived"];

/** True while the client is shown the agent: from acceptance to the end of a mission that took place. */
export function showsAssignedAgent(status: string): boolean {
  return WITH_AGENT.includes(status);
}

/** True while the agent is still to be met: the client is reminded how to check them. */
export function agentStillToMeet(status: string): boolean {
  return BEFORE_MEETING.includes(status);
}

/**
 * What the waiting screen shown after payment does when it reads the
 * mission's status again:
 *  - `waiting`: nothing yet, it stays;
 *  - `agent`: an agent accepted, it gives way to the mission screen,
 *    which says who is coming;
 *  - `called_off`: the mission was cancelled or nobody could take it, it
 *    gives way to the mission screen, which says what happened.
 * An unknown status waits: the screen never jumps on something it does
 * not understand.
 */
export type WaitOutcome = "waiting" | "agent" | "called_off";

export function waitOutcome(status: string | null | undefined): WaitOutcome {
  if (!status) return "waiting";
  if (WITH_AGENT.includes(status)) return "agent";
  if (CALLED_OFF.includes(status)) return "called_off";
  return "waiting";
}

export interface AssignedAgentInput {
  name: string | null | undefined;
  rating: number | string | null | undefined;
  missionsDone: number | string | null | undefined;
  certificateSeries?: string | null;
  certificateNumber?: string | null;
}

export interface AssignedAgentFacts {
  /** The agent's name as registered, or null when there is none to show. */
  name: string | null;
  /** 1 to 5, one decimal; null when the agent has no rating yet. */
  rating: number | null;
  /** Missions carried out to the end; null when there are none, so "0 missions" is never shown. */
  missionsDone: number | null;
  /** The professional certificate the company verified for this agent; null when none is on record. */
  certificate: VerifiedCertificate | null;
}

/**
 * Cleans what the server sent for display. A figure that is missing or
 * makes no sense is left out rather than shown as zero.
 */
export function assignedAgentFacts(input: AssignedAgentInput): AssignedAgentFacts {
  const name = typeof input.name === "string" && input.name.trim() !== "" ? input.name.trim() : null;

  const ratingNumber = input.rating === null || input.rating === undefined ? NaN : Number(input.rating);
  const rating =
    Number.isFinite(ratingNumber) && ratingNumber >= 1 && ratingNumber <= 5 ? Math.round(ratingNumber * 10) / 10 : null;

  const doneNumber =
    input.missionsDone === null || input.missionsDone === undefined ? NaN : Number(input.missionsDone);
  const missionsDone = Number.isFinite(doneNumber) && doneNumber >= 1 ? Math.floor(doneNumber) : null;

  return {
    name,
    rating,
    missionsDone,
    certificate: verifiedCertificate(input.certificateSeries, input.certificateNumber),
  };
}

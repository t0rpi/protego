/**
 * A mission carried by a team of two or three agents (registry B8).
 *
 * The client asks for a number of agents (`missions.agent_count`); the
 * mission waits in the dispatch queue until that many have accepted,
 * and the first one to accept leads the team: only the lead (or a
 * dispatcher) moves the mission forward. These helpers turn the
 * numbers the server gives into what each screen has to say.
 */

export interface TeamProgress {
  /** How many agents the client asked for (at least one). */
  needed: number;
  /** How many have accepted so far, never more than needed. */
  accepted: number;
  /** How many are still to be found. */
  missing: number;
  complete: boolean;
}

function wholeNumber(value: number | null | undefined, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? Math.max(0, Math.floor(value)) : fallback;
}

/** True for a mission booked with more than one agent. */
export function isTeamMission(agentCount: number | null | undefined): boolean {
  return wholeNumber(agentCount, 1) > 1;
}

export function teamProgress(
  agentCount: number | null | undefined,
  acceptedCount: number | null | undefined
): TeamProgress {
  const needed = Math.max(wholeNumber(agentCount, 1), 1);
  const accepted = Math.min(wholeNumber(acceptedCount, 0), needed);
  return { needed, accepted, missing: needed - accepted, complete: accepted >= needed };
}

/**
 * What an agent who has accepted is on a mission:
 * - "waiting": the team is still filling (the mission is not assigned
 *   yet), nobody sets off;
 * - "lead": moves the mission forward (also the one agent of a mission
 *   without a team);
 * - "member": sees the brief and the mission's state, can write, raise
 *   an SOS and report an incident, but the steps are the lead's.
 */
export type AgentTeamRole = "waiting" | "lead" | "member";

export function agentTeamRole(facts: {
  missionStatus: string;
  agentCount: number | null | undefined;
  isLead: boolean | null | undefined;
}): AgentTeamRole {
  if (facts.missionStatus === "confirmed") return "waiting";
  if (!isTeamMission(facts.agentCount)) return "lead";
  return facts.isLead ? "lead" : "member";
}

/** The server's refusal when a team member who is not the lead tries one of the lead's steps. */
export function isNotTeamLeadRefusal(error: { code?: string | null; message?: string | null } | null | undefined): boolean {
  if (!error) return false;
  return error.code === "PT009" || (error.message ?? "").includes("not_team_lead");
}

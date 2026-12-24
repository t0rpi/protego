/**
 * Agents who drive (founder, 2026-12-23). A mission on which the agent
 * is at the wheel goes only to an agent whose driving licence the
 * company has verified; agents without one get missions on foot,
 * missions where the client drives their own car, or a place on a team.
 * The server enforces it (20261223100001_agents_who_drive.sql); these
 * are the same rules for the screens, so that nothing is offered that
 * the server would refuse.
 *
 * The service is protection, not transport: the agent who drives is a
 * bodyguard at the wheel, and the screens never call them anything else.
 *
 * Pure: the caller supplies the date.
 */
export type WhoDrives = "agent" | "client" | "nobody";

/** Who is at the wheel, from how the client chose to travel. */
export function whoDrives(mobility: string | null | undefined, clientDrives: boolean | null | undefined): WhoDrives {
  if (mobility === "protego_vehicle") return "agent";
  if (mobility === "client_vehicle") return clientDrives ? "client" : "agent";
  return "nobody";
}

export type DrivingLicenceState = "none" | "valid" | "expired";

/**
 * Where an agent's licence stands on a given day. Both dates are
 * calendar dates written YYYY-MM-DD (the day in Romania), which compare
 * correctly as text.
 */
export function drivingLicenceState(validUntil: string | null | undefined, today: string): DrivingLicenceState {
  if (!validUntil) return "none";
  return validUntil >= today ? "valid" : "expired";
}

/** How many days before its last day a licence is pointed out to the dispatcher. */
export const DRIVING_LICENCE_WARN_DAYS = 30;

/**
 * Whole days until the last day a licence is valid: 0 on that day, 1
 * the day before. Null without a date or once it has passed. An expired
 * licence used to tell nobody beforehand: it showed up as "expirat" in
 * the list, on the day an agent could no longer be sent to drive.
 */
export function drivingLicenceDaysLeft(validUntil: string | null | undefined, today: string): number | null {
  if (!validUntil || drivingLicenceState(validUntil, today) !== "valid") return null;
  const day = (text: string) => {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text.trim());
    return match ? Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])) : Number.NaN;
  };
  const days = Math.round((day(validUntil) - day(today)) / 86_400_000);
  return Number.isFinite(days) && days >= 0 ? days : null;
}

/** Whether a valid licence is close enough to its last day to be pointed out. */
export function drivingLicenceExpiresSoon(validUntil: string | null | undefined, today: string): boolean {
  const days = drivingLicenceDaysLeft(validUntil, today);
  return days !== null && days <= DRIVING_LICENCE_WARN_DAYS;
}

/** What is wrong with the date a dispatcher typed, or null when it can be recorded. */
export function drivingLicenceEntryProblem(validUntil: string, today: string): "missing" | "expired" | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(validUntil.trim())) return "missing";
  return validUntil.trim() >= today ? null : "expired";
}

/**
 * Whether a mission may be offered to an agent. Alone, the agent would
 * have to drive; on a team one driver is enough, so anyone may be
 * offered a place (the server keeps the last one for a driver).
 */
export function mayBeOfferedMission(input: {
  mobility: string | null | undefined;
  clientDrives: boolean | null | undefined;
  agentCount: number | null | undefined;
  agentCanDrive: boolean;
}): boolean {
  if (whoDrives(input.mobility, input.clientDrives) !== "agent") return true;
  if ((input.agentCount ?? 1) > 1) return true;
  return input.agentCanDrive;
}

/**
 * What an agent is told about the wheel on a mission they are offered
 * or have accepted. Alone, the agent drives. On a team one of them
 * drives: an agent with a verified licence may be the one, an agent
 * without one is not.
 */
export type AgentAtTheWheel = "you" | "client" | "you_or_teammate" | "teammate";

export function agentAtTheWheel(input: {
  mobility: string | null | undefined;
  clientDrives: boolean | null | undefined;
  agentCount: number | null | undefined;
  agentCanDrive: boolean;
}): AgentAtTheWheel | null {
  const who = whoDrives(input.mobility, input.clientDrives);
  if (who === "nobody") return null;
  if (who === "client") return "client";
  if ((input.agentCount ?? 1) > 1) return input.agentCanDrive ? "you_or_teammate" : "teammate";
  return "you";
}

type ServerError = { code?: string | null; message?: string | null } | null | undefined;

/** The server refused because the agent has no verified, unexpired licence (PT010). */
export function isDrivingLicenceRefusal(error: ServerError): boolean {
  if (!error) return false;
  return error.code === "PT010" || (error.message ?? "").includes("no_driving_licence");
}

/** The server kept the last place on a team for an agent who drives (PT011). */
export function isTeamNeedsDriverRefusal(error: ServerError): boolean {
  if (!error) return false;
  return error.code === "PT011" || (error.message ?? "").includes("team_needs_driver");
}

/** The server refused a licence whose date has already passed (PT012). */
export function isLicenceExpiredRefusal(error: ServerError): boolean {
  if (!error) return false;
  return error.code === "PT012" || (error.message ?? "").includes("licence_expired");
}

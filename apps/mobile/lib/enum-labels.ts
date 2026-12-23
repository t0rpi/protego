/**
 * P2d QA fix: translation-key maps for the DB enums that were being
 * rendered raw to users (founder QA: "protect_ride/formal/
 * protego_vehicle on agent offer; PROTECT_RIDE/ESCORT/HOURLY in client
 * wizard header" — the latter was the raw serviceKey string plus
 * s.stepLabel's textTransform: "uppercase"). Centralized here since both
 * the client booking wizard and the agent offer screen need the same
 * service/dress-code/mobility labels.
 */
export const SERVICE_TITLE_KEY: Record<string, string> = {
  protect_ride: "home.rideTitle",
  escort: "home.escortTitle",
  hourly: "home.hourlyTitle",
};

export const DRESS_CODE_KEY: Record<string, string> = {
  formal: "booking.dressFormal",
  casual: "booking.dressCasual",
  discreet: "booking.dressCivil",
};

export const MOBILITY_KEY: Record<string, string> = {
  protego_vehicle: "booking.vehProtego",
  client_vehicle: "booking.vehClient",
  on_foot: "booking.onFoot",
};

// The same three, as the agent reads them: "Vehiculul meu" is the
// client's word for their own car, and on the agent's screens it read
// as the agent's (agent pass, 2026-12-22).
export const AGENT_MOBILITY_KEY: Record<string, string> = {
  protego_vehicle: "agentApp.mobilityProtego",
  client_vehicle: "agentApp.mobilityClient",
  on_foot: "agentApp.mobilityOnFoot",
};

// Who is at the wheel, as the agent is told (agentAtTheWheel in the
// domain package): alone the agent drives; on a team one of them does.
export const AT_THE_WHEEL_KEY: Record<"you" | "client" | "you_or_teammate" | "teammate", string> = {
  you: "agentApp.drivesYou",
  client: "agentApp.drivesClient",
  you_or_teammate: "agentApp.drivesYouOrTeammate",
  teammate: "agentApp.drivesTeammate",
};

// Whom a saved person is to the client. "self" has no label: it is the
// client's own entry, never shown as a relation.
export const PERSON_RELATION_KEY: Record<string, string> = {
  child: "booking.relationChild",
  parent: "booking.relationParent",
  partner: "booking.relationPartner",
  other: "booking.relationOther",
};

export const CONTEXT_KIND_KEY: Record<string, string> = {
  usual: "booking.kindUsual",
  stranger: "booking.kindStranger",
  atm: "booking.kindAtm",
  club: "booking.kindClub",
};

// The agent's own mission, as the agent reads it on Home. The client's
// wording for the same statuses ("agent în drum") is in home.status.
export const AGENT_MISSION_STATUS_KEY: Record<string, string> = {
  // Accepted, in a team that is still filling (the mission is not assigned yet).
  confirmed: "agentApp.missionStatus.confirmed",
  assigned: "agentApp.missionStatus.assigned",
  enroute: "agentApp.missionStatus.enroute",
  arrived: "agentApp.missionStatus.arrived",
  active: "agentApp.missionStatus.active",
};

import type { Audience } from "../entrance/audience";

/**
 * Where a tap on a notification leads.
 *
 * A push carries three things and only them (the server's push_data):
 * which event it is, which mission, and - for an offer - which offer.
 * The screen it opens reads everything else from the server, as the
 * signed-in person, so nothing here can show a person something that
 * is not theirs: a mission that is someone else's simply is not found.
 *
 * Only ids that look like ids get into an address. Anything this does
 * not know leads nowhere: the app opens where it was.
 */
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function idOf(value: unknown): string | null {
  return typeof value === "string" && ID.test(value) ? value.toLowerCase() : null;
}

/** The events a client is told about, and the ones an agent is. */
const CLIENT_EVENTS = new Set([
  "mission_confirmed",
  "agent_arrived",
  "mission_completed",
  "sos_acknowledged",
]);
const AGENT_EVENTS = new Set(["offer_received", "destination_changed"]);

export function notificationTarget(data: unknown, audience: Audience = "any"): string | null {
  if (!data || typeof data !== "object") return null;
  const said = data as Record<string, unknown>;
  const event = typeof said.event === "string" ? said.event : null;
  const missionId = idOf(said.mission_id);
  const offerId = idOf(said.offer_id);

  // An offer: the agent's offer screen. Pushes sent before the event
  // travelled with them carried the offer's id alone.
  if (offerId && (event === null || event === "offer_received")) {
    return audience === "client" ? null : `/agent/offer/${offerId}`;
  }
  if (event === null) return null;

  if (AGENT_EVENTS.has(event)) {
    if (audience === "client" || !missionId) return null;
    return `/agent/mission/${missionId}`;
  }
  if (CLIENT_EVENTS.has(event)) {
    if (audience === "agent") return null;
    if (missionId) return `/mission/${missionId}`;
    // An alert sent from Shield, outside any mission.
    return event === "sos_acknowledged" ? "/shield" : null;
  }
  return null;
}

/**
 * What to do with a tapped notification, given where the app stands:
 * still starting (keep it), signed in with the door open (go), or
 * anything else - signed out, or at the wrong door - (drop it: a tap
 * must not carry over into another person's session).
 */
export type NotificationOpenMoment = "wait" | "go" | "drop";

export function notificationOpenMoment(app: {
  starting: boolean;
  signedIn: boolean;
  doorOpen: boolean;
}): NotificationOpenMoment {
  if (app.starting) return "wait";
  return app.signedIn && app.doorOpen ? "go" : "drop";
}

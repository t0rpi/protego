/**
 * Small rules of the client's live mission screen that are worth
 * testing on their own: the steps shown while an agent is being found,
 * when the client has the SOS button and which position goes with an
 * SOS, and the dispatch number the call button dials.
 */

// ---------------------------------------------------------------------
// The steps shown between payment and the agent's departure (audit of
// 2026-12-11, proposal H3). No time is ever promised here.
// ---------------------------------------------------------------------

export type WaitStepState = "done" | "now" | "next";

export type WaitStepKey =
  | "received"
  | "searching"
  | "sending"
  | "offer_sent"
  | "waiting_answer"
  | "agent_confirmed";

export interface WaitStep {
  key: WaitStepKey;
  state: WaitStepState;
}

/**
 * `offerSent` is the server's answer to "has an offer for this mission
 * gone out to agents?": true, false, or null when the app could not ask.
 * Without an answer the middle step says only what is true either way.
 */
export function missionWaitSteps(status: string, offerSent: boolean | null): WaitStep[] {
  if (status === "assigned") {
    return [
      { key: "received", state: "done" },
      { key: "offer_sent", state: "done" },
      { key: "agent_confirmed", state: "done" },
    ];
  }
  if (offerSent === true) {
    return [
      { key: "received", state: "done" },
      { key: "offer_sent", state: "done" },
      { key: "waiting_answer", state: "now" },
    ];
  }
  if (offerSent === false) {
    return [
      { key: "received", state: "done" },
      { key: "sending", state: "now" },
      { key: "agent_confirmed", state: "next" },
    ];
  }
  return [
    { key: "received", state: "done" },
    { key: "searching", state: "now" },
    { key: "agent_confirmed", state: "next" },
  ];
}

// ---------------------------------------------------------------------
// SOS on a mission (audit proposal J3): from the moment the agent sets
// off until the end. The server enforces the same list (trigger_sos).
// ---------------------------------------------------------------------

const CLIENT_SOS_STATUSES = ["enroute", "arrived", "active"];

export function clientCanRaiseSos(status: string): boolean {
  return CLIENT_SOS_STATUSES.includes(status);
}

export interface SosPoint {
  lat: number;
  lng: number;
}

export type SosPosition = (SosPoint & { source: "own" | "agent" }) | null;

/**
 * The position that goes with a client's SOS.
 *
 * The client's own position, when the phone gave one. Otherwise the
 * agent's last position, but only while protection is active: then the
 * two are together and it says where the client is. Before they have
 * met, the agent's position is somewhere else entirely, and a wrong
 * place on a dispatcher's map is worse than none: nothing is sent, and
 * the dispatcher works from the mission's addresses.
 */
export function sosPositionToSend(input: {
  status: string;
  own: SosPoint | null;
  agent: SosPoint | null;
}): SosPosition {
  const usable = (point: SosPoint | null): point is SosPoint =>
    point !== null &&
    Number.isFinite(point.lat) &&
    Number.isFinite(point.lng) &&
    Math.abs(point.lat) <= 90 &&
    Math.abs(point.lng) <= 180;

  if (usable(input.own)) return { lat: input.own.lat, lng: input.own.lng, source: "own" };
  if (input.status === "active" && usable(input.agent)) {
    return { lat: input.agent.lat, lng: input.agent.lng, source: "agent" };
  }
  return null;
}

// ---------------------------------------------------------------------
// The call button: an ordinary call to dispatch from the client's phone.
// ---------------------------------------------------------------------

/**
 * The link the call button opens, or null when there is no usable
 * number (then the button is not shown at all). The number comes from
 * dispatch settings, in international form; anything else is refused
 * here too, so a mistyped setting can never dial something odd.
 */
export function dispatchCallUrl(phone: string | null | undefined): string | null {
  if (typeof phone !== "string") return null;
  return /^\+[1-9][0-9]{7,14}$/.test(phone) ? `tel:${phone}` : null;
}

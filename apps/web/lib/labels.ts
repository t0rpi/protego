/**
 * Romanian labels for the enum values the dispatcher screens used to
 * print exactly as stored ("active", "hourly", "protego_vehicle").
 * Wording follows the mobile app's own strings (packages/config i18n:
 * home.status.*, home.*Title, booking.veh*, booking.dress*,
 * booking.pref*). The console is Romanian-only, like the rest of its
 * text. A value missing from a map is shown as stored rather than
 * hidden, so a new enum value is visible, just not yet translated.
 */
const MISSION_STATUS_LABEL: Record<string, string> = {
  draft: "ciornă",
  quoted: "ofertă de preț",
  review: "în verificare",
  confirmed: "confirmată",
  assigned: "agent alocat",
  enroute: "agent în drum",
  arrived: "agent a ajuns",
  active: "în desfășurare",
  done: "încheiată",
  cancelled_client: "anulată de client",
  cancelled_agent: "anulată de agent",
  cancelled_dispatcher: "anulată de dispecerat",
  no_agent_available: "fără agent disponibil",
};

// The names the client reads in the app (home.rideTitle, home.escortTitle,
// home.hourlyTitle), so a dispatcher and a client on the phone say the
// same words. The keys stored in the database did not change.
const SERVICE_LABEL: Record<string, string> = {
  protect_ride: "Drum protejat",
  escort: "Însoțire",
  hourly: "Protecție cu ora",
};

const MOBILITY_LABEL: Record<string, string> = {
  protego_vehicle: "Vehicul PROTEGO",
  client_vehicle: "Vehiculul clientului",
  on_foot: "Pe jos / la locație",
};

const DRESS_CODE_LABEL: Record<string, string> = {
  formal: "Business formal",
  casual: "Business casual",
  discreet: "Discret / civil",
};

const AGENT_PREFERENCE_LABEL: Record<string, string> = {
  any: "Indiferent",
  female: "Agent femeie",
  male: "Agent bărbat",
};

function lookup(map: Record<string, string>, value: string | null | undefined): string {
  if (!value) return "—";
  return map[value] ?? value;
}

// Who the protected person is to the client (booking.relation*).
const PERSON_RELATION_LABEL: Record<string, string> = {
  child: "copil",
  parent: "părinte",
  partner: "partener",
  other: "altcineva",
};

export const personRelationLabel = (value: string | null | undefined) => lookup(PERSON_RELATION_LABEL, value);
export const missionStatusLabel = (value: string | null | undefined) => lookup(MISSION_STATUS_LABEL, value);
export const serviceLabel = (value: string | null | undefined) => lookup(SERVICE_LABEL, value);
export const mobilityLabel = (value: string | null | undefined) => lookup(MOBILITY_LABEL, value);

// The client's answer to "what kind of trip is this" (booking.kind*).
const CONTEXT_KIND_LABEL: Record<string, string> = {
  usual: "drum obișnuit",
  stranger: "întâlnire cu necunoscut",
  atm: "retragere numerar",
  club: "ieșire din club",
};

export const contextKindLabel = (value: string | null | undefined) => lookup(CONTEXT_KIND_LABEL, value);
export const dressCodeLabel = (value: string | null | undefined) => lookup(DRESS_CODE_LABEL, value);
export const agentPreferenceLabel = (value: string | null | undefined) => lookup(AGENT_PREFERENCE_LABEL, value);

/**
 * An agent with no name on file used to show up as a bare UUID in the
 * suggestions list and as "—" in the active-missions table — as if the
 * mission had no agent at all.
 */
export function agentDisplayName(fullName: string | null | undefined, agentId: string): string {
  return fullName?.trim() || `Agent fără nume · ${agentId.slice(0, 8)}`;
}

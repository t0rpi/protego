/**
 * Romanian copy for the two public share pages (/mission-share/<token>
 * and /s/<token>). Kept in one file, like lib/labels.ts: the web app is
 * Romanian-only until its text moves to the shared i18n files.
 *
 * Nothing here promises a response time or an intervention: the pages
 * say what has happened, and send anyone who fears immediate danger to
 * 112 (MASTERPROMPT closed decision 1).
 */

export const SHARE_TEXT = {
  loading: "Se încarcă…",
  loadFailed: "Nu am putut încărca pagina. Verifică internetul; încercăm din nou singuri.",
  refreshNote: "Pagina se actualizează singură.",
  disclaimer: "PROTEGO nu înlocuiește 112. Dacă persoana e în pericol imediat, sună la 112.",
  openMap: "Deschide în Google Maps",
  positionAt: (time: string) => `Primită la ${time}`,
  positionStale: (minutes: number) =>
    minutes === 1 ? "Poziția e de acum un minut." : `Poziția e veche de ${minutes} minute.`,
} as const;

export const MISSION_SHARE_TEXT = {
  eyebrow: "Misiune de protecție PROTEGO, partajată cu tine",
  unnamedClient: "Client PROTEGO",
  agent: (name: string) => `Agent: ${name}`,
  positionLabel: "Ultima poziție primită de la agent",
  positionEmpty: "Poziția live nu e disponibilă acum. Apare după ce agentul pleacă spre punctul de întâlnire.",
  invalid: "Linkul nu e valid sau a fost retras.",
  expired: "Misiunea s-a încheiat. Partajarea live nu mai e activă.",
  cancelled: "Misiunea a fost anulată. Partajarea nu mai e activă.",
  // After the mission is done the server says how it ended and when,
  // with no position. "Arrived safely" is the server's word: it is said
  // only when no SOS and no incident report exist on the mission.
  arrivedTitle: "A ajuns cu bine",
  arrivedBody: (time: string) => `Misiunea de protecție s-a încheiat la ${time}.`,
  endedTitle: "Misiunea s-a încheiat",
  endedBody: (time: string) => `S-a încheiat la ${time}. Ia legătura cu această persoană ca să afli cum e.`,
  afterEndNote: "După încheierea misiunii poziția nu se mai arată.",
} as const;

/** What a trusted contact reads for each mission status the link can show. */
const MISSION_STAGE: Record<string, { title: string; body: string }> = {
  review: { title: "Rezervare în verificare", body: "Dispeceratul verifică rezervarea." },
  confirmed: { title: "Rezervare confirmată", body: "Dispeceratul alocă un agent." },
  assigned: { title: "Agent alocat", body: "Agentul urmează să plece spre punctul de întâlnire." },
  enroute: { title: "Agentul e pe drum", body: "Se îndreaptă spre punctul de întâlnire." },
  arrived: { title: "Agentul a ajuns", body: "E la punctul de întâlnire." },
  active: { title: "Protecție în desfășurare", body: "Agentul e alături de persoana protejată." },
};

const MISSION_STAGE_FALLBACK = { title: "Rezervare în pregătire", body: "Misiunea nu a început încă." };

export function missionShareStage(status: string): { title: string; body: string } {
  return MISSION_STAGE[status] ?? MISSION_STAGE_FALLBACK;
}

export const SHIELD_SHARE_TEXT = {
  eyebrow: "Locație partajată cu tine din PROTEGO Shield",
  unnamedOwner: "O persoană din cercul tău",
  positionLabel: "Ultima poziție primită",
  positionEmpty: "Nu am primit încă nicio poziție de la telefonul acestei persoane.",
  invalid: "Linkul nu e valid sau a fost retras.",
  expired: "Alerta s-a încheiat. Partajarea nu mai e activă.",
} as const;

export interface ShieldAlertText {
  tone: "danger" | "warn";
  title: string;
  body: string;
}

/**
 * The alert a Shield link was created by, if any. A link sent by hand
 * ("share with my circle now") has no event and shows no alert.
 */
export function shieldShareAlert(
  eventType: string | null | undefined,
  eventStatus: string | null | undefined
): ShieldAlertText | null {
  if (eventType === "sos") {
    return {
      tone: "danger",
      title: "A apăsat butonul SOS",
      body:
        eventStatus === "acknowledged"
          ? "Un dispecer PROTEGO a preluat alerta. Încearcă să iei legătura cu această persoană."
          : "Alerta a ajuns la dispeceratul PROTEGO. Încearcă să iei legătura cu această persoană.",
    };
  }
  if (eventType === "wwm_expired") {
    return {
      tone: "warn",
      title: "Nu a confirmat că a ajuns",
      body: "Avea pornit „Walk With Me” și nu a confirmat sosirea la timpul stabilit. Încearcă să iei legătura cu această persoană.",
    };
  }
  return null;
}

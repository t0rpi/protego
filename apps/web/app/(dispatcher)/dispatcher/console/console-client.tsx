"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  bookedTimeStatus,
  chargedTotal,
  computeMapBounds,
  decodePolyline,
  endedToday,
  ENDED_MISSION_STATUSES,
  formatMoney,
  formatWorkPhone,
  isCertificateRefusal,
  isDrivingLicenceRefusal,
  mayBeOfferedMission,
  missionOutcome,
  type MissionOutcome,
  type PaymentRow,
  startOfDayIn,
  whoDrives,
  workPhoneCallUrl,
  isChildRelation,
  overrunStatus,
  summarizeFunnel,
  type FunnelRow,
  projectToUnit,
  rankAgentSuggestions,
  SOS_PROTOCOL_STEPS,
  type AgentSuggestionInput,
  type MapMarker,
} from "@protego/domain";
import { BrandMark } from "../../../../lib/brand/brand-mark";
import { RealMap } from "../../../../lib/maps/real-map";
import { createClient } from "../../../../lib/supabase/client";
import { AgentsTab } from "./agents-panel";
import { FeedbackTab } from "./feedback-panel";
import { IdentityTab } from "./identity-panel";
import { TeamTab } from "./team-panel";
import {
  agentDisplayName,
  agentPreferenceLabel,
  contextKindLabel,
  dressCodeLabel,
  missionStatusLabel,
  mobilityLabel,
  personRelationLabel,
  serviceLabel,
} from "../../../../lib/labels";

type Tab = "map" | "sos" | "risk" | "identity" | "agents" | "messages" | "handover" | "reports" | "team";

/**
 * Every hour the console shows is Romania's, whatever the computer in
 * the dispatch room is set to: a dispatcher reads "până la 14:30" to an
 * agent and a client who are both on Romanian time.
 */
const DISPATCH_TIME_ZONE = "Europe/Bucharest";

const TAB_LABEL: Record<Tab, string> = {
  map: "Misiuni",
  sos: "Alerte SOS",
  risk: "Risc ridicat",
  identity: "Identități",
  agents: "Agenți",
  messages: "Mesaje clienți",
  handover: "Predare tură",
  reports: "Rapoarte",
  team: "Echipă",
};

// What an alert is and where it stands, as a dispatcher says it: the
// list showed the database's own words ("wwm_expired · open").
const SOS_KIND_LABEL: Record<string, string> = {
  sos: "SOS apăsat",
  wwm_expired: "Walk With Me neconfirmat la timp",
  circle_share: "Poziție trimisă cercului de încredere",
  fake_call: "Apel fals folosit",
};
const SOS_STATUS_LABEL: Record<string, string> = {
  open: "nepreluată",
  acknowledged: "preluată, în lucru",
  resolved: "rezolvată",
  cancelled_false_alarm: "alarmă falsă",
};

/** What is waiting for the dispatcher, counted by the shell every few seconds. */
interface WaitingCounts {
  sos: number;
  risk: number;
  queue: number;
  active: number;
  /** Incident reports the agents have sent in the last 24 hours. */
  incidents: number;
}

/** An active mission past the time its client booked. Nothing ends such
 * a mission but a person: the console calls the dispatcher when the
 * booked time ends and once more when the reserve held on the card is
 * spent (found on the founder's test mission, 2026-12-23). */
interface OverrunRow {
  id: string;
  service_key: string;
  city: string;
  minutes_over: number;
  /** Minutes of the reserve still unused; 0 once it is spent. */
  reserve_minutes_left: number;
  /** Past the reserve: time that can no longer be charged. */
  past_reserve: boolean;
}

/** The lists whose new arrivals are announced, on any tab. */
type ArrivalKind = "sos" | "risk" | "overrun" | "queue" | "incident";
const NO_ARRIVALS: Record<ArrivalKind, number> = { sos: 0, risk: 0, overrun: 0, queue: 0, incident: 0 };
const ARRIVAL_TAB: Record<ArrivalKind, Tab> = {
  sos: "sos",
  risk: "risk",
  overrun: "map",
  queue: "map",
  incident: "map",
};
const ARRIVAL_KINDS: ArrivalKind[] = ["sos", "risk", "overrun", "incident", "queue"];

// An agent's incident report, in the words the agent chose from
// (agentApp.incidentKind.*, agentApp.severityLevel.* in the app).
const INCIDENT_KIND_LABEL: Record<string, string> = {
  client_dispute: "Neînțelegere cu clientul",
  safety_concern: "Pericol sau amenințare",
  vehicle_issue: "Problemă cu mașina",
  other: "Altceva",
};
const INCIDENT_SEVERITY_LABEL: Record<string, string> = { low: "mică", medium: "medie", high: "mare" };

/** How the agent travels with the client, and whether the agent drives:
 * a mission where the agent is at the wheel needs an agent with a
 * verified driving licence; with the client's own car the client may be
 * the one who drives (founder, 2026-12-23). */
function travelLabel(
  mobility: string | null | undefined,
  clientDrives: boolean | null | undefined
): { text: string; drives: boolean } {
  const drives = whoDrives(mobility, clientDrives) === "agent";
  if (mobility === "protego_vehicle") return { text: "cu vehicul PROTEGO", drives };
  if (mobility === "client_vehicle") {
    return { text: drives ? "cu mașina clientului" : "cu mașina clientului · conduce clientul", drives };
  }
  return { text: "pe jos", drives };
}

/** What the blinking title and the pill in the header say about them: the alert first. */
function arrivalsLine(arrived: Record<ArrivalKind, number>): string | null {
  if (arrived.sos > 0) return arrived.sos === 1 ? "Alertă SOS nouă" : `${arrived.sos} alerte SOS noi`;
  if (arrived.risk > 0) {
    return arrived.risk === 1 ? "Misiune nouă cu risc ridicat" : `${arrived.risk} misiuni noi cu risc ridicat`;
  }
  // One call when the booked time ends, one more when the reserve is spent.
  if (arrived.overrun > 0) return "Misiune peste timpul rezervat";
  if (arrived.incident > 0) {
    return arrived.incident === 1 ? "Raport de incident nou" : `${arrived.incident} rapoarte de incident noi`;
  }
  if (arrived.queue > 0) {
    return arrived.queue === 1 ? "Misiune nouă de trimis unui agent" : `${arrived.queue} misiuni noi de trimis unui agent`;
  }
  return null;
}

// P3 QA fix (founder): "it's confusing — notifications arrive but it's
// unclear what to DO... any new dispatcher understands the job without
// training." A one-line subtitle under the tab nav, naming the actual
// task on that tab, not just its title.
const TAB_SUBTITLE: Record<Tab, string> = {
  map: "Fiecare misiune plătită ajunge aici. O trimiți agenților, apoi o urmărești până se încheie.",
  sos: "Preia alerta, sună imediat, bifează pașii protocolului, apoi închide cu jurnal completat.",
  risk: "Sună clientul, verifică identitatea (nivel 2, în „Identități”), apoi decide individual — confirmă sau refuză.",
  identity:
    "Un client rezervă prima dată doar după ce i-ai verificat identitatea. Uită-te la fotografia actului și la fotografia lui, apoi aprobă sau refuză cu un motiv.",
  agents:
    "Un agent primește oferte doar după ce i-ai verificat atestatul profesional după original. Seria și numărul înregistrate aici sunt arătate clientului la care merge agentul. Tot aici înregistrezi permisul de conducere: fără el, agentul nu primește misiuni la care conduce.",
  messages:
    "Ce scriu clienții despre o misiune încheiată sau anulată. Citește, sună clientul dacă e nevoie, apoi marchează mesajul ca preluat.",
  handover: "Lasă un sumar scris pentru dispecerul care preia tura după tine.",
  reports: "Câți oameni văd o ofertă și câți o plătesc, pe servicii și pe prețuri.",
  team: "Aici dai și retragi rolul de dispecer. Fiecare dispecer are contul lui, cu numele lui: așa se știe cine a făcut fiecare lucru.",
};

const DEFAULT_TITLE = "PROTEGO — Dispecer";

type AudioContextClass = typeof AudioContext;

/**
 * Dispatcher-5 fix (2026-08-05): "audible alert on new mission/SOS
 * arrival — dispatchers don't stare at the screen." No audio asset to
 * host/bundle — a short beep is generated procedurally via the Web
 * Audio API. `urgent` (SOS) uses a higher pitch + a second pulse so it
 * reads as more alarming than a routine new-mission chime.
 *
 * F8 fix (2026-08-07, audit-findings.md): a fresh AudioContext starts
 * "suspended" in most browsers until the page has seen a user gesture —
 * the original version created one per beep and never checked its
 * state, so an alert arriving before the dispatcher had clicked
 * anywhere could fail completely silently. Reuses a single context
 * (also addresses the audit's minor note about never closing them),
 * unlocked/resumed on the console's first click/keydown, and the visual
 * fallback below (title blink + unread badge) covers the case where
 * sound never gets unlocked at all.
 */
function beepOn(ctx: AudioContext, urgent: boolean) {
  const schedule = (delayMs: number, freq: number) => {
    setTimeout(() => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.2, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.35);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.35);
    }, delayMs);
  };
  schedule(0, urgent ? 1046 : 784);
  if (urgent) schedule(400, 1046);
}

const EMPTY_MAP_MESSAGE =
  "Pozițiile live ale agenților vor apărea aici pe măsură ce misiunile pornesc.\nMomentan nicio poziție de afișat.";

/**
 * The console's map: Google's map (streets, satellite on a button) when
 * the app has a map key, the schematic drawing otherwise.
 */
function DispatcherMap(props: {
  markers: MapMarker[];
  encodedPolyline?: string | null;
  height?: number;
  emptyMessage?: string;
  /** A press on a mark: the console says who it is. */
  onMarkerPress?: (marker: MapMarker) => void;
}) {
  const height = props.height ?? 260;
  return (
    <RealMap
      markers={props.markers}
      encodedPolyline={props.encodedPolyline}
      height={height}
      emptyNote={props.emptyMessage ?? EMPTY_MAP_MESSAGE}
      onMarkerPress={props.onMarkerPress}
      fallback={<DispatcherMapSchematic {...props} height={height} />}
    />
  );
}

// The colours of the real map (packages/ui, maps/google-map.ts): gold is
// an agent, white a place of the client's, amber a mission still
// waiting for an agent, red an alert.
const MAP_MARKER_COLOR: Record<MapMarker["kind"], string> = {
  origin: "#FFFFFF",
  destination: "#FFFFFF",
  agent: "var(--gold)",
  mission: "var(--warn)",
  sos: "var(--danger)",
};

/** What each colour on the console's map is, under the map. */
const MAP_LEGEND: { color: string; ring?: boolean; text: string }[] = [
  { color: "var(--gold)", text: "agent în misiune" },
  { color: "#FFFFFF", text: "locul clientului" },
  { color: "var(--warn)", ring: true, text: "misiune care așteaptă un agent" },
  { color: "var(--danger)", text: "alertă SOS" },
];

/**
 * Pass B (2026-08-07) — design/HANDOFF.md §6 Map slot, web side: same
 * props shape as packages/ui's mobile Map (markers + optional encoded
 * polyline), rendered as real DOM SVG/positioned divs since the
 * dispatcher console is a plain browser page (no react-native-svg
 * question here — this was never going to need a native rebuild).
 * Pins are absolutely-positioned divs (not SVG circles) so they stay
 * perfectly round regardless of the panel's aspect ratio; the route
 * line, when present, is the one thing actually drawn as SVG since a
 * thin dashed line tolerates the non-uniform scaling a stretched
 * viewBox introduces far better than a circle would.
 *
 * Since 2026-12-06 this schematic drawing is the fallback: with a map
 * key, DispatcherMap below shows Google's map instead.
 */
function DispatcherMapSchematic({
  markers,
  encodedPolyline,
  height = 260,
  emptyMessage = EMPTY_MAP_MESSAGE,
  onMarkerPress,
}: {
  markers: MapMarker[];
  encodedPolyline?: string | null;
  height?: number;
  emptyMessage?: string;
  onMarkerPress?: (marker: MapMarker) => void;
}) {
  const route = encodedPolyline ? decodePolyline(encodedPolyline) : [];
  const boundsPoints = [...markers.map((m) => ({ lat: m.lat, lng: m.lng })), ...route];
  const bounds = computeMapBounds(boundsPoints);

  return (
    <div
      className="relative w-full overflow-hidden rounded-lg"
      style={{ height, backgroundColor: "#101216" }}
    >
      <div className="absolute left-0 right-0 top-[38%] h-px" style={{ backgroundColor: "#1B1E24" }} />
      <div className="absolute bottom-0 top-0 left-[30%] w-px" style={{ backgroundColor: "#22252C" }} />

      {route.length > 1 ? (
        <svg className="absolute inset-0 h-full w-full" preserveAspectRatio="none" viewBox="0 0 100 100">
          <polyline
            points={route.map((p) => {
              const u = projectToUnit(p, bounds);
              return `${u.x * 100},${u.y * 100}`;
            }).join(" ")}
            fill="none"
            stroke="var(--gold)"
            strokeWidth={0.6}
            strokeDasharray="2.5,2"
            vectorEffect="non-scaling-stroke"
          />
        </svg>
      ) : null}

      {markers.length === 0 ? (
        // P3 QA fix (founder): "an explanatory placeholder on the map
        // panel (currently bare frames)" — a one-line caption easy to
        // miss on an otherwise empty dark box. Explains what the panel
        // is FOR and why it's empty right now, not just "no data".
        <div className="absolute inset-0 flex items-center justify-center px-6 text-center">
          <p className="whitespace-pre-line text-sm text-[var(--text-secondary)]">{emptyMessage}</p>
        </div>
      ) : (
        markers.map((marker) => {
          const unit = projectToUnit(marker, bounds);
          const color = MAP_MARKER_COLOR[marker.kind];
          const isLive = marker.kind === "agent" || marker.kind === "sos";
          return (
            <div
              key={marker.id}
              className="absolute -translate-x-1/2 -translate-y-1/2"
              style={{ left: `${unit.x * 100}%`, top: `${unit.y * 100}%`, cursor: onMarkerPress ? "pointer" : undefined }}
              title={marker.label ?? marker.kind}
              role={onMarkerPress ? "button" : undefined}
              aria-label={marker.label ?? marker.kind}
              onClick={onMarkerPress ? () => onMarkerPress(marker) : undefined}
            >
              {isLive ? (
                <div
                  className={`absolute left-1/2 top-1/2 h-6 w-6 -translate-x-1/2 -translate-y-1/2 rounded-full ${
                    marker.kind === "sos" ? "animate-pulse" : ""
                  }`}
                  style={{ backgroundColor: color, opacity: 0.22 }}
                />
              ) : null}
              <div
                className="relative h-2.5 w-2.5 rounded-full border-2"
                style={{ backgroundColor: color, borderColor: "#101216" }}
              />
            </div>
          );
        })
      )}
    </div>
  );
}

/** Dispatcher-2 fix: "waiting since / X min ago" per queue/alert row. */
function formatElapsed(createdAt: string, now: Date): string {
  const mins = Math.max(0, Math.floor((now.getTime() - new Date(createdAt).getTime()) / 60000));
  if (mins < 1) return "chiar acum";
  if (mins < 60) return `${mins} min`;
  const hours = Math.floor(mins / 60);
  if (hours < 48) return `${hours}h ${mins % 60}min`;
  // A mission left open for months read "2823h 12min".
  return `${Math.floor(hours / 24)} zile`;
}

interface TimedMissionRow {
  id: string;
  city: string;
  started_at: string | null;
  duration_hours: number | null;
  service_id: string;
  services: { key: string } | null;
}

/**
 * The active missions past their booked time, each with where it stands
 * against the reserve held on the card. Null when the reserve could not
 * be read: a mission said to be "inside the reserve" on a guess would be
 * worse than a strip that says its numbers are old.
 *
 * The server is asked about a mission only once its booked hours have
 * passed (an extension may still move the end), and the reserve is read
 * only when at least one mission is past its time.
 */
async function readOverruns(
  supabase: ReturnType<typeof createClient>,
  rows: TimedMissionRow[]
): Promise<OverrunRow[] | null> {
  const now = new Date();
  const late: { row: TimedMissionRow; minutesOver: number }[] = [];
  for (const row of rows) {
    const serviceKey = row.services?.key ?? "";
    if (!TIME_SERVICES.has(serviceKey) || !row.started_at || !row.duration_hours) continue;
    const startedAt = new Date(row.started_at);
    const bookedHours = Number(row.duration_hours);
    if (bookedTimeStatus({ startedAt, bookedHours, now }).phase !== "over") continue;
    const { data: paidExtensionHours } = await supabase.rpc("mission_paid_extension_hours", { p_mission_id: row.id });
    const paidHours = Number(paidExtensionHours);
    const time = bookedTimeStatus({
      startedAt,
      bookedHours,
      paidExtensionHours: Number.isFinite(paidHours) && paidHours > 0 ? paidHours : 0,
      now,
    });
    if (time.phase === "over") late.push({ row, minutesOver: time.minutesOver });
  }
  if (late.length === 0) return [];

  // The reserve is a price setting (pricing_config.hold_extra_hours),
  // read from the server each time and never written here as a number.
  const { data: reserves, error } = await supabase
    .from("pricing_config")
    .select("service_id, city, hold_extra_hours")
    .in("service_id", Array.from(new Set(late.map(({ row }) => row.service_id))));
  if (error) return null;

  return late
    .map(({ row, minutesOver }) => {
      const reserve = (reserves ?? []).find((r) => r.service_id === row.service_id && r.city === row.city);
      const status = overrunStatus(minutesOver, Number(reserve?.hold_extra_hours ?? 0));
      return {
        id: row.id,
        service_key: row.services?.key ?? "",
        city: row.city,
        minutes_over: minutesOver,
        reserve_minutes_left: status.reserveMinutesLeft,
        past_reserve: status.stage === "past_reserve",
      };
    })
    .sort((a, b) => Number(b.past_reserve) - Number(a.past_reserve) || b.minutes_over - a.minutes_over);
}

export function ConsoleClient() {
  const [tab, setTab] = useState<Tab>("map");
  const [now, setNow] = useState(() => new Date());
  const [dispatcherName, setDispatcherName] = useState<string | null>(null);
  // Who is signed in, and whether they are an admin: only an admin sees
  // the "Echipă" tab (the server checks the same in every function it uses).
  const [ownId, setOwnId] = useState<string | null>(null);
  const [isAdmin, setIsAdmin] = useState(false);
  const audioCtxRef = useRef<AudioContext | null>(null);
  // What arrived since the dispatcher last looked at that list.
  const [arrived, setArrived] = useState<Record<ArrivalKind, number>>(NO_ARRIVALS);
  const arrivedLine = arrivalsLine(arrived);

  useEffect(() => {
    const interval = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(interval);
  }, []);

  // F8 fix: unlock/resume the shared AudioContext on the console's first
  // click or keypress anywhere on the page — most browsers keep a fresh
  // context suspended until a user gesture happens.
  useEffect(() => {
    function unlock() {
      if (!audioCtxRef.current) {
        try {
          const AudioContextCtor =
            window.AudioContext || (window as unknown as { webkitAudioContext: AudioContextClass }).webkitAudioContext;
          audioCtxRef.current = new AudioContextCtor();
        } catch {
          return;
        }
      }
      if (audioCtxRef.current.state !== "running") {
        audioCtxRef.current.resume().catch(() => undefined);
      }
    }
    window.addEventListener("click", unlock);
    window.addEventListener("keydown", unlock);
    return () => {
      window.removeEventListener("click", unlock);
      window.removeEventListener("keydown", unlock);
    };
  }, []);

  // F8 fix: title-blink + unread-count visual fallback — guaranteed to
  // work even when sound never gets unlocked (or the tab is muted).
  useEffect(() => {
    if (arrivedLine === null) {
      document.title = DEFAULT_TITLE;
      return;
    }
    let flipped = false;
    const interval = setInterval(() => {
      document.title = flipped ? DEFAULT_TITLE : `🔴 ${arrivedLine}`;
      flipped = !flipped;
    }, 1000);
    return () => {
      clearInterval(interval);
      document.title = DEFAULT_TITLE;
    };
  }, [arrivedLine]);

  const announce = useCallback((kind: ArrivalKind, howMany: number) => {
    setArrived((prev) => ({ ...prev, [kind]: prev[kind] + howMany }));
    const ctx = audioCtxRef.current;
    if (ctx && ctx.state === "running") {
      beepOn(ctx, kind === "sos");
    }
    // If sound isn't unlocked yet, it's silently skipped here — the
    // title blink + the tile marked "nou" are the guaranteed-to-work fallback.
  }, []);

  function selectTab(key: Tab) {
    setTab(key);
    // Opening the tab that shows the new arrival is a clear enough
    // "I've seen it": its tile and the title stop calling.
    setArrived((prev) => ({
      sos: key === "sos" ? 0 : prev.sos,
      risk: key === "risk" ? 0 : prev.risk,
      overrun: key === "map" ? 0 : prev.overrun,
      queue: key === "map" ? 0 : prev.queue,
      incident: key === "map" ? 0 : prev.incident,
    }));
  }

  useEffect(() => {
    const supabase = createClient();
    supabase.auth.getUser().then(async ({ data }) => {
      if (!data.user) return;
      const { data: profile } = await supabase.from("profiles").select("full_name, role").eq("id", data.user.id).single();
      setDispatcherName(profile?.full_name ?? data.user.email ?? null);
      setOwnId(data.user.id);
      setIsAdmin(profile?.role === "admin");
    });
  }, []);

  // F1 fix (2026-08-07): a failed capture must be visible to whichever
  // dispatcher is on shift, not just discoverable by an admin who
  // happens to open /admin/payments.
  // 2026-12-05: it used to count every failed charge ever recorded, so
  // one old failure kept the warning on for good. It now counts what
  // needs doing: finished missions with money still to be charged
  // (missions_awaiting_charge(), migration 20261205140001).
  // Client messages nobody has taken up yet ("Mesaje clienți"). Asked
  // every half minute, like the count below; on a server that does not
  // have the function yet the answer is an error and the count stays 0.
  const [waitingMessages, setWaitingMessages] = useState(0);
  const checkWaitingMessages = useCallback(async () => {
    const { data } = await createClient().rpc("mission_feedback_waiting");
    setWaitingMessages(typeof data === "number" ? data : 0);
  }, []);
  useEffect(() => {
    const first = setTimeout(checkWaitingMessages, 0);
    const interval = setInterval(checkWaitingMessages, 30000);
    return () => {
      clearTimeout(first);
      clearInterval(interval);
    };
  }, [checkWaitingMessages]);

  // People who asked, from the app, to work as agents and wait for the
  // office ("Agenți"): the certificate, then the admin's decision.
  const [waitingAgentRequests, setWaitingAgentRequests] = useState(0);
  const checkWaitingAgentRequests = useCallback(async () => {
    const { count } = await createClient()
      .from("agents")
      .select("id", { count: "exact", head: true })
      .eq("status", "in_review")
      .not("applied_at", "is", null)
      .is("declined_at", null);
    setWaitingAgentRequests(typeof count === "number" ? count : 0);
  }, []);
  useEffect(() => {
    const first = setTimeout(checkWaitingAgentRequests, 0);
    const interval = setInterval(checkWaitingAgentRequests, 30000);
    return () => {
      clearTimeout(first);
      clearInterval(interval);
    };
  }, [checkWaitingAgentRequests]);

  // Clients whose identity photos wait for a decision ("Identități").
  // A client cannot book for the first time until someone looks, so the
  // number is asked as often as the messages' and shown with them.
  const [waitingIdentities, setWaitingIdentities] = useState(0);
  const checkWaitingIdentities = useCallback(async () => {
    const { count } = await createClient()
      .from("identity_verifications")
      .select("id", { count: "exact", head: true })
      .eq("status", "pending");
    setWaitingIdentities(typeof count === "number" ? count : 0);
  }, []);
  useEffect(() => {
    const first = setTimeout(checkWaitingIdentities, 0);
    const interval = setInterval(checkWaitingIdentities, 30000);
    return () => {
      clearTimeout(first);
      clearInterval(interval);
    };
  }, [checkWaitingIdentities]);

  // What is waiting, asked for here, in the shell, every five seconds,
  // whichever tab is open (dispatcher pass, 2026-12-23). Until now each
  // tab watched only its own list: an SOS rang only for a dispatcher who
  // already had the SOS tab open, a new paid mission only on the first
  // tab, and two alerts stayed open for hours with nothing on the first
  // screen saying so. These are the lists the tabs themselves read: open
  // alerts, high-risk missions to confirm, paid missions with no agent,
  // and a count of the missions that have one.
  const [waiting, setWaiting] = useState<WaitingCounts | null>(null);
  const [waitingAsOf, setWaitingAsOf] = useState<Date | null>(null);
  // Checks in a row that brought no answer. Three of them (a quarter of
  // a minute) and the strip says its numbers are old: a console showing
  // a calm zero while it hears nothing is the worst failure it can have.
  const [missedChecks, setMissedChecks] = useState(0);
  // Active missions past their booked time, read with the counts.
  const [overruns, setOverruns] = useState<OverrunRow[]>([]);
  // The mission a line of the strip asked to open, for the first tab.
  const [missionToOpen, setMissionToOpen] = useState<{ id: string; asked: number } | null>(null);
  const knownWaiting = useRef<Record<ArrivalKind, Set<string>> | null>(null);
  const checkingWaiting = useRef(false);
  const checkWaiting = useCallback(async () => {
    if (checkingWaiting.current) {
      // The check before this one has not answered yet.
      setMissedChecks((n) => n + 1);
      return;
    }
    checkingWaiting.current = true;
    try {
      const supabase = createClient();
      const dayAgo = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
      const [sos, risk, queue, active, incident, timed] = await Promise.all([
        supabase.from("shield_events").select("id").in("status", ["open", "acknowledged"]),
        supabase.from("missions").select("id").eq("status", "review"),
        supabase.from("missions").select("id").eq("status", "confirmed"),
        supabase
          .from("missions")
          .select("id", { count: "exact", head: true })
          .in("status", ["assigned", "enroute", "arrived", "active"]),
        // What the agents report from a mission. No screen of the
        // console read these until 2026-12-23: the agent's app said
        // "the report goes to dispatch" and it went nowhere.
        supabase.from("incident_reports").select("id").gte("created_at", dayAgo),
        // Missions under protection: the ones whose booked time can run out.
        supabase
          .from("missions")
          .select("id, city, started_at, duration_hours, service_id, services(key)")
          .eq("status", "active"),
      ]);
      if (sos.error || risk.error || queue.error || active.error || incident.error || timed.error) {
        setMissedChecks((n) => n + 1);
        return;
      }
      const over = await readOverruns(supabase, (timed.data ?? []) as unknown as TimedMissionRow[]);
      if (over === null) {
        setMissedChecks((n) => n + 1);
        return;
      }
      const seen: Record<ArrivalKind, Set<string>> = {
        sos: new Set((sos.data ?? []).map((row) => row.id)),
        risk: new Set((risk.data ?? []).map((row) => row.id)),
        // Two moments per mission, each announced once: the booked time
        // is over, and the reserve is spent.
        overrun: new Set(over.flatMap((row) => (row.past_reserve ? [`${row.id}:over`, `${row.id}:reserve`] : [`${row.id}:over`]))),
        queue: new Set((queue.data ?? []).map((row) => row.id)),
        incident: new Set((incident.data ?? []).map((row) => row.id)),
      };
      // The sound and the "nou" mark are for what arrived since the last
      // check, never for what was already there when the console opened.
      const before = knownWaiting.current;
      if (before) {
        for (const kind of ARRIVAL_KINDS) {
          const fresh = Array.from(seen[kind]).filter((id) => !before[kind].has(id)).length;
          if (fresh > 0) announce(kind, fresh);
        }
      }
      knownWaiting.current = seen;
      setWaiting({
        sos: seen.sos.size,
        risk: seen.risk.size,
        queue: seen.queue.size,
        active: active.count ?? 0,
        incidents: seen.incident.size,
      });
      setOverruns(over);
      setWaitingAsOf(new Date());
      setMissedChecks(0);
    } catch {
      setMissedChecks((n) => n + 1);
    } finally {
      checkingWaiting.current = false;
    }
  }, [announce]);
  useEffect(() => {
    const first = setTimeout(checkWaiting, 0);
    const interval = setInterval(checkWaiting, 5000);
    return () => {
      clearTimeout(first);
      clearInterval(interval);
    };
  }, [checkWaiting]);

  const [failedPayments, setFailedPayments] = useState(0);
  useEffect(() => {
    const supabase = createClient();
    async function checkFailedPayments() {
      const { data } = await supabase.rpc("missions_awaiting_charge");
      setFailedPayments(typeof data === "number" ? data : 0);
    }
    checkFailedPayments();
    const interval = setInterval(checkFailedPayments, 30000);
    return () => clearInterval(interval);
  }, []);

  // The tiles of "Ce te așteaptă acum", in the order a dispatcher takes
  // them: a person in danger, a client waiting for a call, a paid
  // mission with no agent, missions to watch, messages to answer.
  const waitingTiles: {
    key: string;
    tab: Tab;
    label: string;
    count: number | null;
    fresh: number;
    urgent?: boolean;
  }[] = [
    { key: "sos", tab: "sos", label: "Alerte SOS deschise", count: waiting?.sos ?? null, fresh: arrived.sos, urgent: true },
    {
      key: "risk",
      tab: "risk",
      label: "Risc ridicat: de sunat clientul",
      count: waiting?.risk ?? null,
      fresh: arrived.risk,
    },
    {
      key: "queue",
      tab: "map",
      label: "Misiuni care așteaptă un agent",
      count: waiting?.queue ?? null,
      fresh: arrived.queue,
    },
    {
      key: "active",
      tab: "map",
      label:
        overruns.length > 0
          ? `Misiuni cu agent · ${overruns.length} peste timpul rezervat`
          : "Misiuni cu agent, de urmărit",
      count: waiting?.active ?? null,
      fresh: arrived.overrun,
      urgent: overruns.length > 0,
    },
    {
      key: "incident",
      tab: "map",
      label: "Rapoarte de incident, ultimele 24 de ore",
      count: waiting?.incidents ?? null,
      fresh: arrived.incident,
    },
    {
      key: "identity",
      tab: "identity",
      label: "Identități de verificat",
      count: waiting === null ? null : waitingIdentities,
      fresh: 0,
    },
    {
      key: "agent-requests",
      tab: "agents",
      label: "Cereri de agent",
      count: waiting === null ? null : waitingAgentRequests,
      fresh: 0,
    },
    {
      key: "messages",
      tab: "messages",
      label: "Mesaje de la clienți",
      count: waiting === null ? null : waitingMessages,
      fresh: 0,
    },
  ];
  // The number each tab's name carries, when there is one.
  const tabCount: Partial<Record<Tab, number>> = {
    map: (waiting?.queue ?? 0) + (waiting?.active ?? 0),
    sos: waiting?.sos ?? 0,
    risk: waiting?.risk ?? 0,
    identity: waitingIdentities,
    agents: waitingAgentRequests,
    messages: waitingMessages,
  };

  return (
    <main className="min-h-screen p-6 text-[var(--text-primary)]">
      <div className="mb-3 flex items-center justify-between text-sm text-[var(--text-secondary)]">
        <div className="flex items-center gap-4">
          <BrandMark size="sm" />
          <span>{dispatcherName ? `Dispecer: ${dispatcherName}` : null}</span>
        </div>
        <div className="flex items-center gap-3">
          {arrivedLine !== null ? (
            <button
              onClick={() =>
                selectTab(ARRIVAL_TAB[ARRIVAL_KINDS.find((kind) => arrived[kind] > 0) ?? "queue"])
              }
              className="animate-pulse rounded-full bg-[var(--danger)] px-3 py-1 text-xs font-semibold text-white"
              title="Apasă ca să o vezi"
            >
              🔴 {arrivedLine}
            </button>
          ) : null}
          {failedPayments > 0 ? (
            <span className="rounded-full bg-[var(--danger)] px-3 py-1 text-xs font-semibold text-white">
              {failedPayments}{" "}
              {failedPayments === 1 ? "misiune încheiată cu plata neîncasată" : "misiuni încheiate cu plata neîncasată"}
            </span>
          ) : null}
          {/* A clock: the second the server drew is never the second the
              browser starts at, and that is fine. */}
          <span suppressHydrationWarning className="font-mono text-base text-[var(--text-primary)]">
            {now.toLocaleTimeString("ro-RO", {
              hour: "2-digit",
              minute: "2-digit",
              second: "2-digit",
              timeZone: DISPATCH_TIME_ZONE,
            })}
          </span>
        </div>
      </div>
      {/* What needs the dispatcher now, most urgent first. Each tile is
          a number and what it counts, and leads to where the work is. */}
      <section aria-label="Ce te așteaptă acum" className="mb-4">
        <h1 className="mb-2 text-xs font-semibold uppercase tracking-widest text-[var(--text-secondary)]">
          Ce te așteaptă acum
        </h1>
        <div className="grid grid-cols-2 gap-2 md:grid-cols-3 lg:grid-cols-6">
          {waitingTiles.map((tile) => (
            <button
              key={tile.key}
              onClick={() => selectTab(tile.tab)}
              aria-label={`${tile.label}: ${tile.count ?? "se numără"}${tile.fresh > 0 ? ", nou" : ""}`}
              className={`rounded-md border px-3 py-2 text-left ${
                tile.count
                  ? tile.urgent
                    ? "border-[var(--danger)] bg-[var(--danger)]/10"
                    : "border-[var(--gold)]"
                  : "border-[var(--border)]"
              }`}
            >
              <span
                className={`block font-mono text-2xl font-semibold ${
                  tile.count
                    ? tile.urgent
                      ? "text-[var(--danger)]"
                      : "text-[var(--gold)]"
                    : "text-[var(--text-secondary)]"
                }`}
              >
                {tile.count ?? "–"}
                {tile.fresh > 0 ? (
                  <span className="ml-2 inline-block animate-pulse rounded-full bg-[var(--danger)] px-2 py-0.5 align-middle font-sans text-xs text-white">
                    nou
                  </span>
                ) : null}
              </span>
              <span className="block text-xs text-[var(--text-secondary)]">{tile.label}</span>
            </button>
          ))}
        </div>
        {/* A mission past its booked time: who to call and what can be
            done, on every tab, until the client extends or the mission
            is ended. */}
        {overruns.map((row) => (
          <div
            key={row.id}
            role="alert"
            className="mt-2 flex flex-wrap items-center justify-between gap-3 rounded-md border border-[var(--danger)] bg-[var(--danger)]/10 px-3 py-2 text-sm"
          >
            <p>
              <span className="font-semibold text-[var(--danger)]">
                {row.past_reserve ? "A trecut și de rezerva plătită" : "Timpul rezervat s-a încheiat"}
              </span>{" "}
              · {serviceLabel(row.service_key)} · {row.city} · depășit cu {row.minutes_over} min.{" "}
              {row.past_reserve
                ? "De acum timpul nu mai poate fi încasat. Sună agentul acum: clientul prelungește din aplicație sau, dacă e în siguranță, încheie tu misiunea în locul agentului."
                : `Sună agentul: clientul prelungește din aplicație sau misiunea se încheie. Din rezerva plătită ${
                    row.reserve_minutes_left === 1 ? "mai e un minut" : `mai sunt ${row.reserve_minutes_left} min`
                  }.`}
            </p>
            <button
              onClick={() => {
                selectTab("map");
                setMissionToOpen({ id: row.id, asked: Date.now() });
              }}
              className="rounded-md border border-[var(--danger)] px-3 py-1 text-sm font-semibold text-[var(--text-primary)]"
            >
              Deschide misiunea
            </button>
          </div>
        ))}
        {missedChecks >= 3 ? (
          <p role="alert" className="mt-2 rounded-md bg-[var(--danger)] px-3 py-2 text-sm font-semibold text-white">
            {waitingAsOf
              ? `Numerele de mai sus sunt de la ${waitingAsOf.toLocaleTimeString("ro-RO", {
                  hour: "2-digit",
                  minute: "2-digit",
                  second: "2-digit",
                  timeZone: DISPATCH_TIME_ZONE,
                })}. De atunci consola nu a mai primit date: verifică internetul.`
              : "Consola nu primește date: verifică internetul, apoi reîncarcă pagina."}
          </p>
        ) : waiting !== null && waitingTiles.every((tile) => !tile.count) ? (
          <p className="mt-2 text-sm text-[var(--text-secondary)]">Nimic nu te așteaptă acum.</p>
        ) : null}
      </section>

      <nav className="mb-6 flex flex-wrap gap-2 border-b border-[var(--border)] pb-3">
        {(Object.keys(TAB_LABEL) as Tab[])
          .filter((key) => key !== "team" || isAdmin)
          .map((key) => (
            <button
              key={key}
              onClick={() => selectTab(key)}
              className={`rounded-md px-3 py-2 text-sm font-semibold ${
                tab === key ? "bg-[var(--gold)] text-[var(--text-on-gold)]" : "text-[var(--text-secondary)]"
              }`}
            >
              {TAB_LABEL[key]}
              {tabCount[key] ? ` · ${tabCount[key]}` : ""}
            </button>
          ))}
      </nav>

      <p className="mb-6 text-sm text-[var(--text-secondary)]">{TAB_SUBTITLE[tab]}</p>

      {tab === "map" ? (
        <MapQueueTab
          onOpenSos={() => selectTab("sos")}
          overruns={overruns}
          missionToOpen={missionToOpen}
          onMissionOpened={() => setMissionToOpen(null)}
        />
      ) : null}
      {tab === "sos" ? <SosTab /> : null}
      {tab === "risk" ? <HighRiskTab /> : null}
      {tab === "identity" ? <IdentityTab onChanged={checkWaitingIdentities} /> : null}
      {tab === "agents" ? <AgentsTab isAdmin={isAdmin} /> : null}
      {tab === "messages" ? <FeedbackTab onChanged={checkWaitingMessages} /> : null}
      {tab === "handover" ? <HandoverTab /> : null}
      {tab === "reports" ? <ReportsTab /> : null}
      {tab === "team" && isAdmin ? <TeamTab ownId={ownId} /> : null}
    </main>
  );
}

// ---------------------------------------------------------------------------
// Map & queue

interface ActiveMissionRow {
  id: string;
  status: string;
  city: string;
  service_key: string;
  mobility: string | null;
  /** With the client's own car: the client is at the wheel. */
  client_drives: boolean;
  /** The meeting point the client confirmed on the map; null without one. */
  pickup: { lat: number; lng: number } | null;
  /** The agents' names in one line ("Bogdan A., Mihai C."), for the map's labels; null when nobody has accepted. */
  agent_name: string | null;
  /** Everyone who accepted the mission, the lead first, each with the
   * number the company calls them on (agents.work_phone; null when none
   * is on record). One agent, or a team. */
  team: { name: string; phone: string | null }[];
  position: { lat: number; lng: number } | null;
  /** Minutes past the end of the booked time, paid extensions included.
   * Null while the time is not over, and for missions not sold by time. */
  minutes_over: number | null;
  /** When the booked time ends (paid extensions included) and how many
   * minutes are left. Null before protection starts and for missions
   * not sold by time. */
  ends_at: string | null;
  minutes_left: number | null;
}

/** The services sold by time: the ones with a booked end and extensions. */
const TIME_SERVICES = new Set(["escort", "hourly"]);

/**
 * A mission that ended today, as the first tab lists it. Until
 * 2026-12-24 a mission left the console the moment it ended: nobody
 * coming on shift could see what the day had been, and a mission closed
 * by mistake was nowhere to be found.
 */
interface EndedMissionRow {
  id: string;
  city: string;
  service_key: string;
  mobility: string | null;
  client_drives: boolean;
  ended_at: Date;
  outcome: MissionOutcome;
  /** The agents who had accepted it, the lead first; empty when nobody had. */
  agent_names: string[];
  /** What the bank confirmed as taken from the card; null while nothing is confirmed. */
  charged: number | null;
}

/** How a mission ended, in the dispatcher's words. */
const OUTCOME_LABEL: Record<MissionOutcome, string> = {
  done: "încheiată",
  cancelled_client: "anulată de client",
  cancelled_agent: "anulată de agent",
  closed_company: "închisă de dispecerat · cauza la noi",
  closed_client: "închisă de dispecerat · clientul a renunțat sau nu a apărut",
  closed: "închisă de dispecerat",
  no_agent: "fără agent disponibil",
};

const NO_HOLD_MESSAGE =
  "Suma nu mai e blocată pe cardul clientului, deci misiunea nu poate fi trimisă unui agent. Sună clientul sau închide misiunea.";

/** "3 minute", "90 de secunde": the answer window as a dispatcher says it. */
function formatOfferWindow(seconds: number): string {
  if (seconds % 60 !== 0) return `${seconds} de secunde`;
  const minutes = seconds / 60;
  return minutes === 1 ? "un minut" : `${minutes} minute`;
}

/** Statuses a dispatcher can close a mission from (dispatcher_close_mission()). */
const CLOSABLE_STATUSES = ["confirmed", "assigned", "enroute", "arrived", "active"];

/**
 * Why a mission stops. Who pays follows the cause (founder decision,
 * 2026-12-05): the dispatcher picks one from this short list instead of
 * choosing between two buttons that are easy to mix up.
 *   company — the cause is ours: the client pays nothing.
 *   client  — before protection starts, the client gave up or did not
 *             show up: the late-cancellation fee.
 *   stopped — protection has started and stops here: the mission ends
 *             the normal way, the client pays the time used.
 */
type CloseCause = "company" | "client" | "stopped";

interface CloseCauseOption {
  cause: CloseCause;
  title: string;
  description: string;
}

function closeCauseOptions(status: string): CloseCauseOption[] {
  const company: CloseCauseOption = {
    cause: "company",
    title: "Cauza e la noi",
    description:
      "Agentul nu mai poate ajunge sau continua, mașina, o greșeală a noastră. Clientul nu plătește nimic.",
  };
  if (status === "active") {
    return [
      {
        cause: "stopped",
        title: "Protecția se oprește aici",
        description:
          "Clientul a cerut oprirea sau agentul nu poate apăsa „Închei misiunea”. Clientul plătește timpul folosit, agentul e plătit ca de obicei.",
      },
      company,
    ];
  }
  return [
    company,
    {
      cause: "client",
      title: "Clientul a renunțat sau nu a apărut",
      description:
        "Până acceptă un agent, clientul nu plătește nimic. După aceea se aplică taxa de anulare târzie. Dacă agentul plecase spre el, e plătit pentru drum din taxă.",
    },
  ];
}

/** What preview_dispatcher_close() answers. */
interface ClosePreview {
  cause: string;
  from_status: string;
  free_window: boolean;
  /** No agent had accepted: giving the mission up costs the client nothing. */
  before_acceptance?: boolean;
  client_amount: number;
  /** What EACH agent on the mission gets. */
  agent_amount: number | null;
  /** How many agents have accepted the mission (one, or a team). */
  team_size?: number;
}

/** "Agentul primește" for one agent, "Fiecare dintre cei N agenți primește" for a team. */
function agentPaidSubject(teamSize: number | null | undefined): string {
  const team = Number(teamSize ?? 1);
  return team > 1 ? `Fiecare dintre cei ${team} agenți primește` : "Agentul primește";
}

/** The amounts, in a sentence the dispatcher reads before confirming. */
function closePreviewSentence(preview: ClosePreview): string {
  const client =
    preview.client_amount > 0
      ? `Clientul plătește ${formatMoney(preview.client_amount)} lei, luați din suma blocată pe card; restul se eliberează.`
      : preview.cause === "client" && preview.before_acceptance
        ? "Clientul nu plătește nimic: niciun agent nu acceptase încă misiunea. Suma blocată se eliberează."
        : preview.cause === "client" && preview.free_window
          ? "Clientul nu plătește nimic: e încă în fereastra de anulare gratuită. Suma blocată se eliberează."
          : "Clientul nu plătește nimic. Suma blocată pe card se eliberează.";
  const agentAmount = Number(preview.agent_amount ?? 0);
  const agent =
    agentAmount > 0
      ? preview.cause === "client"
        ? ` ${agentPaidSubject(preview.team_size)} ${formatMoney(agentAmount)} lei pentru drum.`
        : ` ${agentPaidSubject(preview.team_size)} ${formatMoney(agentAmount)} lei pentru timpul lucrat; îi plătește firma.`
      : " Agentul nu e plătit.";
  return client + agent;
}

/** An open alert that came with a position, for the console's map. */
interface SosPoint {
  id: string;
  lat: number;
  lng: number;
  created_at: string;
}

/** An incident report sent by an agent from a mission. */
interface IncidentRow {
  id: string;
  mission_id: string;
  agent_id: string;
  incident_type: string;
  severity: string;
  description: string;
  created_at: string;
}

/** The mark of the console's map that was pressed: `kind:id` (see the markers below). */
type PickedMark = { kind: "agent" | "client" | "wait" | "sos"; id: string };

interface QueueRow {
  id: string;
  service_key: string;
  mobility: string | null;
  /** With the client's own car: the client is at the wheel. */
  client_drives: boolean;
  pickup: { lat: number; lng: number } | null;
  city: string;
  elevated_priority: boolean;
  created_at: string;
  /** Offers still waiting for an answer. An offer can be out to several
   * agents at once: the first to accept gets the mission. */
  pending_offers: number;
  /** A team (registry B8): how many agents the client asked for, and
   * who has accepted so far. The mission stays in this queue until all
   * of them have. */
  agent_count: number;
  accepted_agent_ids: string[];
  /** False when the amount is no longer held on the client's card: no
   * agent can be sent until the client pays again. */
  has_valid_hold: boolean;
}

interface AgentOption extends AgentSuggestionInput {
  full_name: string | null;
  is_available: boolean;
  /** False until the company has verified the agent's professional
   * certificate ("Agenți" tab): the server sends such an agent no offer. */
  has_verified_certificate: boolean;
  /** True while the company has the agent's driving licence verified and
   * unexpired: without it the server sends the agent no mission on
   * which the agent drives alone. */
  can_drive: boolean;
}

/** While the code is still to be said: from payment until protection starts. */
const CODE_STATUSES = ["confirmed", "assigned", "enroute", "arrived"];

const NO_LICENCE_MESSAGE =
  "La misiunea asta conduce agentul, iar agentul ales nu are permisul verificat. Alege un agent care conduce sau înregistrează-i permisul, după original, în fila „Agenți”.";

/** Today's date in Romania, YYYY-MM-DD: what a licence's date is compared with. */
function todayInRomania(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Bucharest" }).format(new Date());
}

const NO_CERTIFICATE_MESSAGE =
  "Agentul ales nu are atestatul profesional verificat, deci nu poate primi oferte. Verifică-l după original în fila „Agenți”.";

/** What the client bought on top of the mission, for the dispatcher's detail panel. */
function paidAddons(detail: {
  wait_at_destination_minutes: number | null;
  accompany_inside_minutes: number | null;
  route_stop_requested: boolean;
  round_trip_requested: boolean;
  return_address?: string | null;
}): string[] {
  const lines: string[] = [];
  if (detail.round_trip_requested) {
    lines.push(
      detail.return_address
        ? `dus-întors (întoarcere la altă adresă: ${detail.return_address})`
        : "dus-întors (întoarcere la adresa de preluare)"
    );
  }
  if (detail.route_stop_requested) lines.push("oprire pe traseu");
  if (detail.wait_at_destination_minutes) lines.push(`așteptare la destinație ${detail.wait_at_destination_minutes} min`);
  if (detail.accompany_inside_minutes) lines.push(`agentul intră cu clientul ${detail.accompany_inside_minutes} min`);
  return lines;
}

interface QueueDetail {
  pickup_address: string | null;
  /** The exact pickup point the client confirmed on the map; null for a booking made without it. */
  pickup_lat: number | null;
  pickup_lng: number | null;
  destination_address: string | null;
  pickup_details: string | null;
  destination_details: string | null;
  party_size: number;
  agent_count: number;
  wait_at_destination_minutes: number | null;
  accompany_inside_minutes: number | null;
  route_stop_requested: boolean;
  round_trip_requested: boolean;
  /** Where the way back ends, when that is not the pickup place. */
  return_address: string | null;
  protected_person_name: string | null;
  protected_person_relation: string | null;
  distance_km: number | null;
  scheduled_at: string | null;
  agent_preference: string | null;
  dress_code: string | null;
  mobility: string | null;
  client_drives: boolean;
  service_key: string | null;
  /** Null while the client has not answered the question; such a mission
   * cannot be quoted, so it never reaches the queue. */
  context_threat_known: boolean | null;
  context_kind: string | null;
  context_details: string | null;
  client_name: string | null;
  verification_level: number | null;
  quote_total: number | null;
  /** The mission's four-digit code, or null when it could not be read. */
  code: string | null;
  status: string;
  /** The agents who have accepted the mission, the lead first, each with the number to call them on. */
  agents: { name: string; phone: string | null }[];
}

/** "pe jos", or with which car: a mission with a car needs an agent who drives. */
function TravelBadge({
  mobility,
  clientDrives,
}: {
  mobility: string | null | undefined;
  clientDrives: boolean | null | undefined;
}) {
  const travel = travelLabel(mobility, clientDrives);
  return travel.drives ? (
    <span className="rounded-full border border-[var(--warn)] px-2 py-0.5 text-xs text-[var(--warn)]">
      {travel.text} · agent care conduce
    </span>
  ) : (
    <span className="text-xs text-[var(--text-secondary)]">{travel.text}</span>
  );
}

function MapQueueTab({
  onOpenSos,
  overruns,
  missionToOpen,
  onMissionOpened,
}: {
  onOpenSos: () => void;
  /** Active missions past their booked time, read by the shell. */
  overruns: OverrunRow[];
  /** A mission the strip above asked to open. */
  missionToOpen: { id: string; asked: number } | null;
  /** The request has been served: this tab is built again each time it
   * is opened, and must not open the same details every time. */
  onMissionOpened: () => void;
}) {
  const supabase = createClient();
  const [active, setActive] = useState<ActiveMissionRow[]>([]);
  const [queue, setQueue] = useState<QueueRow[]>([]);
  // Open alerts with a position, and what the agents have reported in
  // the last seven days: both shown on this tab (2026-12-23).
  const [sosPoints, setSosPoints] = useState<SosPoint[]>([]);
  const [incidents, setIncidents] = useState<IncidentRow[]>([]);
  const [incidentsRead, setIncidentsRead] = useState(false);
  const [incidentAgentNames, setIncidentAgentNames] = useState<Record<string, string | null>>({});
  // The missions on screen, by kind of service: all of them, or one kind.
  const [category, setCategory] = useState<string>("all");
  const [picked, setPicked] = useState<PickedMark | null>(null);
  // Whether each list has been read at least once. "No mission" is said
  // only about a list the server has answered for; when an answer does
  // not arrive, what is on screen stays (the strip above says since when).
  const [activeRead, setActiveRead] = useState(false);
  const [queueRead, setQueueRead] = useState(false);
  // What ended today, read apart from the lists above and less often.
  const [ended, setEnded] = useState<EndedMissionRow[]>([]);
  const [endedRead, setEndedRead] = useState(false);
  const [agents, setAgents] = useState<AgentOption[]>([]);
  const [selectedAgent, setSelectedAgent] = useState<Record<string, string>>({});
  const [message, setMessage] = useState<string | null>(null);
  const [sendingId, setSendingId] = useState<string | null>(null);
  // How long an agent has to answer, per city (dispatch_settings); only
  // for telling the dispatcher, the server sets the real deadline.
  const [offerSeconds, setOfferSeconds] = useState<Record<string, number>>({});
  const [now, setNow] = useState(() => new Date());
  const [detailId, setDetailId] = useState<string | null>(null);
  const [detail, setDetail] = useState<QueueDetail | null>(null);
  // The mission's code stays covered until the dispatcher asks for it.
  const [codeShown, setCodeShown] = useState(false);
  // Closing a mission, or ending it in the agent's place: both need a
  // written reason, kept in the audit log.
  const [closeReason, setCloseReason] = useState("");
  const [closeCause, setCloseCause] = useState<CloseCause | null>(null);
  // Kept with the mission it was worked out for; the cause is in the
  // answer itself. Shown only while both still match what is on screen.
  const [closePreview, setClosePreview] = useState<(ClosePreview & { missionId: string }) | null>(null);
  const [closeBusy, setCloseBusy] = useState(false);
  const [closeMessage, setCloseMessage] = useState<string | null>(null);

  useEffect(() => {
    const interval = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(interval);
  }, []);

  // The amounts for the cause picked, asked from the server each time:
  // the console never works them out itself.
  const detailStatus = detail?.status ?? null;
  useEffect(() => {
    if (!detailId || !detailStatus || !closeCause || closeCause === "stopped") return;
    let cancelled = false;
    supabase.rpc("preview_dispatcher_close", { p_mission_id: detailId, p_cause: closeCause }).then(({ data, error }) => {
      if (cancelled) return;
      if (error || !data) {
        setCloseMessage(`Nu am putut calcula sumele: ${error?.message ?? "eroare necunoscută"}`);
        return;
      }
      setClosePreview({ ...(data as unknown as ClosePreview), missionId: detailId });
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [detailId, detailStatus, closeCause]);
  const shownClosePreview =
    closePreview && closePreview.missionId === detailId && closePreview.cause === closeCause ? closePreview : null;

  // A line of the strip above asked for a mission: its details open.
  const askedToOpen = missionToOpen?.asked ?? null;
  useEffect(() => {
    if (!missionToOpen) return;
    void openDetail(missionToOpen.id);
    onMissionOpened();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [askedToOpen]);
  const detailOverrun = overruns.find((row) => row.id === detailId) ?? null;

  async function openDetail(missionId: string) {
    setDetailId(missionId);
    setDetail(null);
    setCodeShown(false);
    setCloseReason("");
    setCloseCause(null);
    setClosePreview(null);
    setCloseMessage(null);
    const { data: m } = await supabase
      .from("missions")
      .select(
        "status, pickup_address, pickup_lat, pickup_lng, destination_address, pickup_details, destination_details, party_size, agent_count, wait_at_destination_minutes, accompany_inside_minutes, route_stop_requested, round_trip_requested, return_address, protected_person_id, distance_km, scheduled_at, agent_preference, dress_code, mobility, client_drives, context_threat_known, context_kind, context_details, client_id, services(key)"
      )
      .eq("id", missionId)
      .single();
    if (!m) return;
    const [{ data: profile }, { data: quote }, { data: person }, { data: codeRow }] = await Promise.all([
      supabase.from("profiles").select("full_name, verification_level").eq("id", m.client_id).single(),
      supabase
        .from("quotes")
        .select("total_estimate")
        .eq("mission_id", missionId)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle(),
      // Set only when the client booked for a saved person, not for themselves.
      m.protected_person_id
        ? supabase.from("protected_persons").select("full_name, relation").eq("id", m.protected_person_id).maybeSingle()
        : Promise.resolve({ data: null }),
      // The mission's code: only the client and the dispatcher can read
      // it (mission_codes). Here for the client who cannot see it.
      supabase.from("mission_codes").select("code").eq("mission_id", missionId).maybeSingle(),
    ]);
    // Who has accepted the mission, the lead first, with the number to
    // call each on: "sună agentul" is said in these very details.
    const { data: acceptedOffers } = await supabase
      .from("mission_offers")
      .select("agent_id, responded_at")
      .eq("mission_id", missionId)
      .eq("status", "accepted")
      .order("responded_at", { ascending: true });
    const acceptedIds = (acceptedOffers ?? []).map((offer) => offer.agent_id);
    const { data: agentRows } =
      acceptedIds.length > 0
        ? await supabase.from("agents").select("id, work_phone, profiles(full_name)").in("id", acceptedIds)
        : { data: [] };
    const missionAgents = acceptedIds.map((id) => {
      const row = (agentRows ?? []).find((agent) => agent.id === id) as
        | { work_phone?: string | null; profiles?: { full_name: string | null } | null }
        | undefined;
      return { name: agentDisplayName(row?.profiles?.full_name ?? null, id), phone: row?.work_phone ?? null };
    });
    setDetail({
      pickup_address: m.pickup_address,
      pickup_lat: m.pickup_lat ?? null,
      pickup_lng: m.pickup_lng ?? null,
      destination_address: m.destination_address,
      pickup_details: m.pickup_details,
      destination_details: m.destination_details,
      party_size: m.party_size,
      agent_count: m.agent_count,
      wait_at_destination_minutes: m.wait_at_destination_minutes,
      accompany_inside_minutes: m.accompany_inside_minutes,
      route_stop_requested: m.route_stop_requested,
      round_trip_requested: m.round_trip_requested,
      return_address: m.return_address ?? null,
      protected_person_name: person?.full_name ?? null,
      protected_person_relation: person?.relation ?? null,
      distance_km: m.distance_km,
      scheduled_at: m.scheduled_at,
      agent_preference: m.agent_preference,
      dress_code: m.dress_code,
      mobility: m.mobility,
      client_drives: m.client_drives ?? false,
      service_key: (m as unknown as { services: { key: string } | null }).services?.key ?? null,
      context_threat_known: m.context_threat_known,
      context_kind: m.context_kind,
      context_details: m.context_details,
      client_name: profile?.full_name ?? null,
      verification_level: profile?.verification_level ?? null,
      quote_total: quote?.total_estimate ?? null,
      code: codeRow?.code ?? null,
      status: m.status,
      agents: missionAgents,
    });
  }

  /** The reason is required by the server too; checked here so the
   * dispatcher is told before anything is sent. */
  function reasonOrWarn(): string | null {
    const reason = closeReason.trim();
    if (reason.length < 5) {
      setCloseMessage("Scrie motivul (cel puțin câteva cuvinte). Rămâne în jurnal.");
      return null;
    }
    return reason;
  }

  /** The mission cannot go on. Who pays follows the cause: ours, the
   * client is charged nothing; the client's (before protection starts),
   * the late-cancellation fee is taken from the amount held on the card
   * and the rest is released. The server works the amounts out. */
  async function closeMission(missionId: string, cause: "company" | "client") {
    const reason = reasonOrWarn();
    if (!reason) return;
    setCloseBusy(true);
    setCloseMessage(null);
    const { data, error } = await supabase.functions.invoke("dispatcher-close-mission", {
      body: { mission_id: missionId, reason, cause },
    });
    setCloseBusy(false);
    const fee = Number(data?.fee ?? 0);
    if (error || !data?.ok) {
      const failures = Array.isArray(data?.failures) ? ` (${data.failures.join("; ")})` : "";
      setCloseMessage(
        data?.closed
          ? fee > 0
            ? `Misiunea e închisă, dar taxa de ${formatMoney(fee)} lei nu s-a putut încasa sau o sumă nu s-a putut elibera acum${failures}. Apare sus ca misiune cu plata neîncasată; anunță administratorul.`
            : `Misiunea e închisă, dar o sumă blocată nu s-a putut elibera acum${failures}. Se eliberează singură în câteva zile; anunță administratorul.`
          : `Nu s-a putut închide: ${data?.error ?? error?.message ?? "eroare necunoscută"}`
      );
      await load();
      return;
    }
    const charged = Number(data.charged ?? 0);
    const agentAmount = Number((data.closed as { agent_amount?: number | null } | null)?.agent_amount ?? 0);
    const closedTeam = (data.closed as { team_size?: number | null } | null)?.team_size ?? 1;
    const clientPart =
      fee > 0
        ? charged >= fee
          ? `Clientul a plătit taxa de ${formatMoney(fee)} lei; restul sumei blocate a fost eliberat.`
          : `Taxa de ${formatMoney(fee)} lei nu s-a putut încasa: nu mai erau bani blocați pe card. Anunță administratorul.`
        : "Clientul nu plătește nimic; suma blocată pe card a fost eliberată.";
    const agentPart =
      agentAmount > 0
        ? cause === "client"
          ? ` ${agentPaidSubject(closedTeam)} ${formatMoney(agentAmount)} lei pentru drum.`
          : ` ${agentPaidSubject(closedTeam)} ${formatMoney(agentAmount)} lei pentru timpul lucrat.`
        : "";
    setMessage(`Misiune închisă. ${clientPart}${agentPart}`);
    setDetailId(null);
    await load();
  }

  /** One confirmation for the cause picked in the panel. */
  async function confirmClose(missionId: string) {
    if (!closeCause) {
      setCloseMessage("Alege cauza. De ea depinde cine plătește.");
      return;
    }
    if (closeCause === "stopped") {
      await completeForAgent(missionId);
      return;
    }
    await closeMission(missionId, closeCause);
  }

  /** The mission did take place and the agent cannot press the button:
   * it ends the normal way, the client is charged the time used and the
   * agent is paid as usual. */
  async function completeForAgent(missionId: string) {
    const reason = reasonOrWarn();
    if (!reason) return;
    setCloseBusy(true);
    setCloseMessage(null);
    const { error } = await supabase.rpc("complete_mission", { p_mission_id: missionId, p_summary: reason });
    if (error) {
      setCloseBusy(false);
      setCloseMessage(`Nu s-a putut încheia: ${error.message}`);
      return;
    }
    const { data: charge, error: chargeError } = await supabase.functions.invoke("capture-mission-payment", {
      body: { mission_id: missionId },
    });
    setCloseBusy(false);
    setMessage(
      chargeError || !charge?.ok
        ? "Misiune încheiată, dar plata nu s-a încasat acum. Apare sus ca misiune cu plata neîncasată."
        : "Misiune încheiată. Timpul folosit a fost încasat, agentul e plătit ca de obicei."
    );
    setDetailId(null);
    await load();
  }

  /** Where an active mission stands against its booked time, counting
   * the extensions the client paid for. The same rule the client's and
   * the agent's screens use (bookedTimeStatus). */
  async function bookedTimeFor(m: {
    id: string;
    status: string;
    started_at: string | null;
    duration_hours: number | null;
    services: unknown;
  }): Promise<{ endsAt: Date; minutesLeft: number; minutesOver: number | null } | null> {
    const serviceKey = (m.services as { key: string } | null)?.key ?? null;
    if (m.status !== "active" || !serviceKey || !TIME_SERVICES.has(serviceKey) || !m.started_at || !m.duration_hours) {
      return null;
    }
    // In hours, from the server: one extension is not the same size at
    // every point of a mission (price audit P14).
    const { data: paidExtensionHours } = await supabase.rpc("mission_paid_extension_hours", { p_mission_id: m.id });
    const paidHours = Number(paidExtensionHours);
    const time = bookedTimeStatus({
      startedAt: new Date(m.started_at),
      bookedHours: Number(m.duration_hours),
      paidExtensionHours: Number.isFinite(paidHours) && paidHours > 0 ? paidHours : 0,
      now: new Date(),
    });
    return {
      endsAt: time.endsAt,
      minutesLeft: time.minutesLeft,
      minutesOver: time.phase === "over" ? time.minutesOver : null,
    };
  }

  async function load() {
    const { data: activeMissions, error: activeError } = await supabase
      .from("missions")
      .select("id, status, city, started_at, duration_hours, mobility, client_drives, pickup_lat, pickup_lng, services(key)")
      .in("status", ["assigned", "enroute", "arrived", "active"]);
    if (activeError) return;

    const rows: ActiveMissionRow[] = [];
    for (const m of activeMissions ?? []) {
      // Everyone who accepted, the lead first. A team has several
      // accepted offers: asking for "the one" returned an error for a
      // team and the row then showed no agent at all (found reading the
      // code, 2026-12-24).
      const { data: offers } = await supabase
        .from("mission_offers")
        .select("agent_id, responded_at")
        .eq("mission_id", m.id)
        .eq("status", "accepted")
        .order("responded_at", { ascending: true });
      const acceptedIds = (offers ?? []).map((offer) => offer.agent_id);
      // The name is read through the agent's own row. An offer has no
      // direct link to a profile, so asking for the name on the offer
      // itself returned nothing and the column showed "—" for every
      // mission (seen in the live test of 2026-12-05).
      const { data: agentRows } =
        acceptedIds.length > 0
          ? await supabase.from("agents").select("id, work_phone, profiles(full_name)").in("id", acceptedIds)
          : { data: [] };
      const team = acceptedIds.map((id) => {
        const row = (agentRows ?? []).find((agent) => agent.id === id) as
          | { work_phone?: string | null; profiles?: { full_name: string | null } | null }
          | undefined;
        return { name: agentDisplayName(row?.profiles?.full_name ?? null, id), phone: row?.work_phone ?? null };
      });
      const time = await bookedTimeFor(m);
      const { data: loc } = await supabase
        .from("mission_latest_location")
        .select("lat, lng")
        .eq("mission_id", m.id)
        .maybeSingle();
      rows.push({
        id: m.id,
        status: m.status,
        city: m.city,
        service_key: (m as unknown as { services: { key: string } | null }).services?.key ?? "",
        mobility: m.mobility,
        client_drives: m.client_drives ?? false,
        pickup: m.pickup_lat !== null && m.pickup_lng !== null ? { lat: m.pickup_lat, lng: m.pickup_lng } : null,
        agent_name: team.length > 0 ? team.map((agent) => agent.name).join(", ") : null,
        team,
        position: loc && loc.lat !== null && loc.lng !== null ? { lat: loc.lat, lng: loc.lng } : null,
        minutes_over: time?.minutesOver ?? null,
        ends_at: time
          ? time.endsAt.toLocaleTimeString("ro-RO", { hour: "2-digit", minute: "2-digit", timeZone: DISPATCH_TIME_ZONE })
          : null,
        minutes_left: time ? time.minutesLeft : null,
      });
    }
    setActive(rows);
    setActiveRead(true);

    const { data: missions, error: queueError } = await supabase
      .from("missions")
      .select("id, city, elevated_priority, created_at, agent_count, mobility, client_drives, pickup_lat, pickup_lng, services(key)")
      .eq("status", "confirmed")
      .order("elevated_priority", { ascending: false })
      .order("created_at", { ascending: true });
    if (queueError) return;

    const { data: pendingOffers } = await supabase
      .from("mission_offers")
      .select("mission_id")
      .eq("status", "pending")
      .gt("expires_at", new Date().toISOString());
    const pendingCount = new Map<string, number>();
    for (const offer of pendingOffers ?? []) {
      pendingCount.set(offer.mission_id, (pendingCount.get(offer.mission_id) ?? 0) + 1);
    }

    // Who has already accepted a mission that is still in the queue:
    // the agents of a team that is not complete yet.
    const queueIds = (missions ?? []).map((row) => row.id);
    const { data: acceptedOffers } = queueIds.length
      ? await supabase.from("mission_offers").select("mission_id, agent_id").eq("status", "accepted").in("mission_id", queueIds)
      : { data: [] as { mission_id: string; agent_id: string }[] };
    const acceptedBy = new Map<string, string[]>();
    for (const offer of acceptedOffers ?? []) {
      acceptedBy.set(offer.mission_id, [...(acceptedBy.get(offer.mission_id) ?? []), offer.agent_id]);
    }

    // Paid in advance: a mission whose amount is no longer held on the
    // client's card cannot be offered to an agent (the server refuses).
    const holdChecks = await Promise.all(
      (missions ?? []).map((row) => supabase.rpc("mission_has_valid_hold", { p_mission_id: row.id }))
    );

    const newQueue: QueueRow[] = (missions ?? []).map((row, index) => ({
      id: row.id,
      service_key: (row as unknown as { services: { key: string } }).services.key,
      mobility: row.mobility,
      client_drives: row.client_drives ?? false,
      pickup: row.pickup_lat !== null && row.pickup_lng !== null ? { lat: row.pickup_lat, lng: row.pickup_lng } : null,
      city: row.city,
      elevated_priority: row.elevated_priority,
      created_at: row.created_at,
      pending_offers: pendingCount.get(row.id) ?? 0,
      agent_count: row.agent_count ?? 1,
      accepted_agent_ids: acceptedBy.get(row.id) ?? [],
      // An answer that failed to arrive is not treated as "no money held".
      has_valid_hold: holdChecks[index]?.data !== false,
    }));
    // A new arrival is announced by the console's shell, on any tab.
    setQueue(newQueue);
    setQueueRead(true);

    // Open alerts that came with a position, for the map. An answer
    // that does not arrive leaves the marks as they were.
    const { data: alertRows, error: alertError } = await supabase
      .from("shield_events")
      .select("id, lat, lng, created_at")
      .in("status", ["open", "acknowledged"])
      .not("lat", "is", null)
      .not("lng", "is", null);
    if (!alertError) {
      setSosPoints(
        (alertRows ?? []).flatMap((row) =>
          row.lat !== null && row.lng !== null
            ? [{ id: row.id, lat: row.lat, lng: row.lng, created_at: row.created_at }]
            : []
        )
      );
    }

    // What the agents have reported, the newest first.
    const weekAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
    const { data: incidentRows, error: incidentError } = await supabase
      .from("incident_reports")
      .select("id, mission_id, agent_id, incident_type, severity, description, created_at")
      .gte("created_at", weekAgo)
      .order("created_at", { ascending: false })
      .limit(30);
    if (!incidentError) {
      setIncidents(incidentRows ?? []);
      setIncidentsRead(true);
      const agentIds = Array.from(new Set((incidentRows ?? []).map((row) => row.agent_id)));
      if (agentIds.length > 0) {
        const { data: people } = await supabase.from("profiles").select("id, full_name").in("id", agentIds);
        if (people) setIncidentAgentNames(Object.fromEntries(people.map((person) => [person.id, person.full_name])));
      }
    }

    const { data: settings } = await supabase.from("dispatch_settings").select("city, offer_seconds");
    setOfferSeconds(Object.fromEntries((settings ?? []).map((row) => [row.city, row.offer_seconds])));

    // Dispatcher-4: show the full active roster (not just currently-free
    // agents) with a visible availability status, so the dispatcher can
    // see who's on shift but busy — rather than agents silently vanishing
    // from the list the moment they're on a mission.
    const { data: agentRows } = await supabase
      .from("agents")
      .select(
        "id, rating, badges, is_available, certificate_verified_at, driving_licence_verified_at, driving_licence_valid_until, profiles(full_name)"
      )
      .eq("status", "active");
    const today = todayInRomania();
    setAgents(
      (agentRows ?? []).map((row) => {
        const badges = Array.isArray(row.badges) ? (row.badges as string[]) : [];
        return {
          agentId: row.id,
          full_name: (row as unknown as { profiles: { full_name: string | null } }).profiles.full_name,
          rating: row.rating,
          badgeCount: badges.length,
          hasVehicle: badges.includes("vehicle"),
          is_available: row.is_available,
          has_verified_certificate: row.certificate_verified_at !== null,
          can_drive:
            row.driving_licence_verified_at !== null &&
            row.driving_licence_valid_until !== null &&
            row.driving_licence_valid_until >= today,
        };
      })
    );
  }

  useEffect(() => {
    load();
    // Dispatcher-2/5: the console had no periodic refresh at all before —
    // "waiting since" timestamps need fresh data to stay meaningful.
    const interval = setInterval(load, 8000);
    return () => clearInterval(interval);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // The missions that ended today, by the Romanian calendar day. An
  // answer that does not arrive leaves the list as it was.
  async function loadEnded() {
    const asOf = new Date();
    const { data: rows, error } = await supabase
      .from("missions")
      .select("id, status, city, mobility, client_drives, completed_at, updated_at, close_cause, services(key)")
      .in("status", [...ENDED_MISSION_STATUSES])
      .gte("updated_at", startOfDayIn(asOf).toISOString())
      .order("updated_at", { ascending: false })
      .limit(100);
    if (error) return;
    const today = endedToday(rows ?? [], asOf);
    const ids = today.map((row) => row.id);
    const namesByMission = new Map<string, string[]>();
    const paymentsByMission = new Map<string, PaymentRow[]>();
    if (ids.length > 0) {
      const [{ data: offers }, { data: payments }] = await Promise.all([
        supabase
          .from("mission_offers")
          .select("mission_id, agent_id, responded_at")
          .in("mission_id", ids)
          .eq("status", "accepted")
          .order("responded_at", { ascending: true }),
        supabase.from("payments").select("mission_id, stripe_payment_intent_id, type, status, amount").in("mission_id", ids),
      ]);
      const agentIds = Array.from(new Set((offers ?? []).map((offer) => offer.agent_id)));
      const { data: people } =
        agentIds.length > 0
          ? await supabase.from("profiles").select("id, full_name").in("id", agentIds)
          : { data: [] as { id: string; full_name: string | null }[] };
      const nameOf = new Map((people ?? []).map((person) => [person.id, person.full_name]));
      for (const offer of offers ?? []) {
        const names = namesByMission.get(offer.mission_id) ?? [];
        names.push(agentDisplayName(nameOf.get(offer.agent_id) ?? null, offer.agent_id));
        namesByMission.set(offer.mission_id, names);
      }
      for (const payment of payments ?? []) {
        const list = paymentsByMission.get(payment.mission_id) ?? [];
        list.push({
          stripe_payment_intent_id: payment.stripe_payment_intent_id,
          type: payment.type,
          status: payment.status,
          amount: Number(payment.amount),
        });
        paymentsByMission.set(payment.mission_id, list);
      }
    }
    setEnded(
      today.flatMap((row) => {
        const outcome = missionOutcome(row.status, row.close_cause);
        if (outcome === null) return [];
        return [
          {
            id: row.id,
            city: row.city,
            service_key: (row as unknown as { services: { key: string } | null }).services?.key ?? "",
            mobility: row.mobility,
            client_drives: row.client_drives ?? false,
            ended_at: row.endedAt,
            outcome,
            agent_names: namesByMission.get(row.id) ?? [],
            charged: chargedTotal(paymentsByMission.get(row.id) ?? []),
          },
        ];
      })
    );
    setEndedRead(true);
  }

  useEffect(() => {
    // The same fetch-on-mount pattern as the lists above; nothing is
    // set before the server has answered.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    loadEnded();
    const interval = setInterval(loadEnded, 30000);
    return () => clearInterval(interval);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const ranked = rankAgentSuggestions(agents);

  // The missions by kind of service, so the dispatcher can look at one
  // kind at a time (founder, 2026-12-23: "să vedem pe categorii ce
  // misiuni sunt"). The kinds are the services on screen right now.
  const serviceKeys = Array.from(new Set([...queue, ...active].map((row) => row.service_key).filter(Boolean)));
  const shownCategory = category === "all" || serviceKeys.includes(category) ? category : "all";
  const inCategory = (row: { service_key: string }) => shownCategory === "all" || row.service_key === shownCategory;
  const shownQueue = queue.filter(inCategory);
  const shownActive = active.filter(inCategory);
  const shownEnded = ended.filter(inCategory);

  // The marks of the map: an agent on a mission (gold), the place of
  // that mission's client (white), a mission waiting for an agent
  // (amber ring), an open alert (red). Each says what it is on hover,
  // and in the line under the map when pressed.
  const mapMarkers: MapMarker[] = [
    ...shownActive.flatMap((m): MapMarker[] =>
      m.pickup
        ? [{ id: `client:${m.id}`, kind: "origin", lat: m.pickup.lat, lng: m.pickup.lng, label: `Locul clientului · ${serviceLabel(m.service_key)}` }]
        : []
    ),
    ...shownQueue.flatMap((row): MapMarker[] =>
      row.pickup
        ? [{ id: `wait:${row.id}`, kind: "mission", lat: row.pickup.lat, lng: row.pickup.lng, label: `Misiune care așteaptă un agent · ${serviceLabel(row.service_key)}` }]
        : []
    ),
    ...shownActive.flatMap((m): MapMarker[] =>
      m.position
        ? [
            {
              id: `agent:${m.id}`,
              kind: "agent",
              lat: m.position.lat,
              lng: m.position.lng,
              icon: m.mobility === "protego_vehicle" ? "car" : "person",
              label: `${m.agent_name ?? "Agent"} · ${missionStatusLabel(m.status)}`,
            },
          ]
        : []
    ),
    ...sosPoints.map(
      (alert): MapMarker => ({ id: `sos:${alert.id}`, kind: "sos", lat: alert.lat, lng: alert.lng, label: "Alertă SOS" })
    ),
  ];
  const pickedActive = picked && (picked.kind === "agent" || picked.kind === "client") ? active.find((m) => m.id === picked.id) : null;
  const pickedWaiting = picked?.kind === "wait" ? queue.find((row) => row.id === picked.id) : null;
  const pickedAlert = picked?.kind === "sos" ? sosPoints.find((alert) => alert.id === picked.id) : null;

  async function sendOffer(missionId: string) {
    const agentId = selectedAgent[missionId];
    if (!agentId) {
      setMessage("Selectează un agent înainte de a trimite oferta.");
      return;
    }
    setSendingId(missionId);
    const { error } = await supabase.rpc("create_mission_offer", { p_mission_id: missionId, p_agent_id: agentId });
    setSendingId(null);
    setMessage(
      !error
        ? "Ofertă trimisă agentului ales."
        : error.code === "PT002" || error.message.includes("no_valid_hold")
          ? NO_HOLD_MESSAGE
          : isCertificateRefusal(error)
            ? NO_CERTIFICATE_MESSAGE
            : isDrivingLicenceRefusal(error)
              ? NO_LICENCE_MESSAGE
              : `Eroare: ${error.message}`
    );
    await load();
  }

  /** One offer to every agent who can take the mission now; the first
   * to accept gets it (founder decision of 2026-12-05). */
  async function sendToAll(missionId: string, city: string) {
    setSendingId(missionId);
    const { data: sent, error } = await supabase.rpc("offer_mission_to_available_agents", {
      p_mission_id: missionId,
    });
    setSendingId(null);
    if (error) {
      setMessage(
        error.code === "PT002" || error.message.includes("no_valid_hold") ? NO_HOLD_MESSAGE : `Eroare: ${error.message}`
      );
    } else if (!sent) {
      setMessage(
        "Niciun agent nu poate primi acum oferta: sunt indisponibili, pe altă misiune, fără atestat verificat, fără permis verificat (la o misiune la care conduce agentul) sau o au deja. Alege un agent din listă sau așteaptă."
      );
    } else {
      const seconds = offerSeconds[city];
      const window = seconds ? ` Au ${formatOfferWindow(seconds)} să răspundă.` : "";
      setMessage(
        sent === 1
          ? `Ofertă trimisă unui agent.${window}`
          : `Ofertă trimisă la ${sent} agenți. O ia primul care acceptă.${window}`
      );
    }
    await load();
  }

  return (
    <div className="flex flex-col gap-8">
      {/* The road of a mission through this console, for whoever sits
          down at it the first time. Closed until asked for. */}
      <details className="rounded-md border border-[var(--border)] px-3 py-2 text-sm">
        <summary className="cursor-pointer font-semibold">Cum merge o misiune, pas cu pas</summary>
        <ol className="mt-2 flex list-decimal flex-col gap-1 pl-5 text-[var(--text-secondary)]">
          <li>
            Clientul rezervă și suma se blochează pe cardul lui. Misiunea apare mai jos, la „Misiuni care așteaptă un
            agent”.
          </li>
          <li>
            Trimiți oferta agenților disponibili sau unuia anume. Primul care acceptă ia misiunea; la o echipă, primii
            care acceptă, până e completă.
          </li>
          <li>
            Misiunea trece la „Misiuni cu agent” și merge prin: agent alocat, agent în drum, agent a ajuns, în
            desfășurare. Pe hartă vezi unde e agentul.
          </li>
          <li>
            Agentul încheie misiunea și abia atunci se încasează banii. Dacă misiunea se blochează, apeși pe rândul ei
            și o închizi tu, cu motivul scris.
          </li>
          <li>
            O misiune cu risc ridicat nu ajunge aici până nu suni clientul și nu o confirmi tu, din „Risc ridicat”.
          </li>
        </ol>
      </details>

      {/* One kind of service at a time, when there is more than one. */}
      {serviceKeys.length > 1 ? (
        <div className="flex flex-wrap items-center gap-2 text-sm" role="group" aria-label="Misiunile pe feluri de serviciu">
          <span className="text-[var(--text-secondary)]">Arată:</span>
          {["all", ...serviceKeys].map((key) => {
            const count = key === "all" ? queue.length + active.length : [...queue, ...active].filter((row) => row.service_key === key).length;
            return (
              <button
                key={key}
                onClick={() => setCategory(key)}
                aria-pressed={shownCategory === key}
                className={`rounded-full border px-3 py-1 text-xs font-semibold ${
                  shownCategory === key
                    ? "border-[var(--gold)] text-[var(--gold)]"
                    : "border-[var(--border)] text-[var(--text-secondary)]"
                }`}
              >
                {key === "all" ? "Toate" : serviceLabel(key)} · {count}
              </button>
            );
          })}
        </div>
      ) : null}

      <section>
        <h2 className="mb-2 text-lg font-semibold">Misiuni care așteaptă un agent · {shownQueue.length}</h2>
        {message ? <p className="mb-2 text-sm text-[var(--gold)]">{message}</p> : null}
        <table className="w-full border-collapse text-sm [&_td]:pr-3 [&_th]:pr-3">
          <thead>
            <tr className="border-b border-[var(--border)] text-left">
              <th className="py-2">Serviciu</th>
              <th className="py-2">Cum se merge</th>
              <th className="py-2">Oraș</th>
              <th className="py-2">Așteaptă de</th>
              <th className="py-2">Prioritate</th>
              <th className="py-2">Agent anume (dacă vrei)</th>
              <th className="py-2">Trimite oferta</th>
            </tr>
          </thead>
          <tbody>
            {shownQueue.length === 0 ? (
              <tr>
                <td colSpan={7} className="py-3 text-[var(--text-secondary)]">
                  {queueRead ? "Nicio misiune plătită nu așteaptă un agent." : "Se citește lista…"}
                </td>
              </tr>
            ) : null}
            {shownQueue.map((row) => (
              <tr
                key={row.id}
                className="cursor-pointer border-b border-[var(--border)] hover:bg-[var(--surface-card)]"
                onClick={() => openDetail(row.id)}
              >
                <td className="py-2">
                  {serviceLabel(row.service_key)}
                  {row.agent_count > 1 ? (
                    <span className="ml-2 rounded-full border border-[var(--border)] px-3 py-1 text-xs font-semibold">
                      echipă: {Math.min(row.accepted_agent_ids.length, row.agent_count)} din {row.agent_count} au acceptat
                    </span>
                  ) : null}
                  {!row.has_valid_hold ? (
                    <span className="ml-2 rounded-full bg-[var(--danger)] px-3 py-1 text-xs font-semibold text-white">
                      fără bani blocați
                    </span>
                  ) : null}
                </td>
                <td className="py-2">
                  <TravelBadge mobility={row.mobility} clientDrives={row.client_drives} />
                </td>
                <td className="py-2">{row.city}</td>
                <td className="py-2 text-xs text-[var(--text-secondary)]">
                  {formatElapsed(row.created_at, now)}
                </td>
                <td className="py-2">
                  {row.elevated_priority ? (
                    <span className="rounded-full bg-[var(--danger)] px-3 py-1 text-xs font-semibold text-white">
                      Prioritate ridicată
                    </span>
                  ) : null}
                </td>
                <td className="py-2" onClick={(e) => e.stopPropagation()}>
                  {/* The closed list keeps a set width: its longest line
                      ("fără permis verificat, nu poate conduce") pushed
                      the table off a 1024-wide screen. Opened, the list
                      shows every line whole. */}
                  <select
                    className="w-56 max-w-full rounded border border-[var(--border)] bg-[var(--surface-card)] px-2 py-1"
                    value={selectedAgent[row.id] ?? ""}
                    onChange={(e) => setSelectedAgent((prev) => ({ ...prev, [row.id]: e.target.value }))}
                  >
                    <option value="">— alege agent —</option>
                    {ranked.map((a) => {
                      // Alone on a mission where the agent drives: only an
                      // agent with a verified licence (the server refuses
                      // the others; the list does not offer them).
                      const mayGo = mayBeOfferedMission({
                        mobility: row.mobility,
                        clientDrives: row.client_drives,
                        agentCount: row.agent_count,
                        agentCanDrive: a.can_drive,
                      });
                      return (
                        <option
                          key={a.agentId}
                          value={a.agentId}
                          disabled={
                            !a.is_available ||
                            !a.has_verified_certificate ||
                            !mayGo ||
                            row.accepted_agent_ids.includes(a.agentId)
                          }
                        >
                          {agentDisplayName(a.full_name, a.agentId)} · ★{a.rating ?? "—"} · {a.badgeCount} insigne
                          {a.hasVehicle ? " · cu mașină" : ""}
                          {a.can_drive ? " · conduce" : ""} ·{" "}
                          {row.accepted_agent_ids.includes(a.agentId)
                            ? "a acceptat, e în echipă"
                            : !a.has_verified_certificate
                              ? "fără atestat verificat"
                              : !mayGo
                                ? "fără permis verificat, nu poate conduce"
                                : a.is_available
                                  ? "disponibil"
                                  : "ocupat"}
                        </option>
                      );
                    })}
                  </select>
                </td>
                <td className="py-2" onClick={(e) => e.stopPropagation()}>
                  {!row.has_valid_hold ? (
                    <span className="text-xs text-[var(--text-secondary)]">
                      nu se poate trimite: suma nu mai e blocată pe card
                    </span>
                  ) : (
                    <div className="flex flex-col items-start gap-1">
                      <button
                        onClick={() => sendToAll(row.id, row.city)}
                        disabled={sendingId === row.id}
                        className="rounded-md bg-[var(--gold)] px-3 py-1 text-xs font-semibold text-[var(--text-on-gold)] disabled:opacity-50"
                      >
                        {sendingId === row.id ? "Se trimite…" : "Trimite tuturor agenților disponibili"}
                      </button>
                      <button
                        onClick={() => sendOffer(row.id)}
                        disabled={sendingId === row.id || !selectedAgent[row.id]}
                        className="rounded-md border border-[var(--border)] px-3 py-1 text-xs disabled:opacity-50"
                      >
                        Doar agentului ales
                      </button>
                      {row.pending_offers > 0 ? (
                        <span className="text-xs text-[var(--text-secondary)]">
                          {row.pending_offers === 1
                            ? "o ofertă așteaptă răspuns"
                            : `${row.pending_offers} oferte așteaptă răspuns`}
                        </span>
                      ) : null}
                    </div>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="mt-2 text-xs text-[var(--text-secondary)]">
          Apasă pe un rând ca să vezi toată misiunea. Lista de agenți e ordonată după notă, insigne și mașină; cât de
          departe e fiecare de client nu se știe înainte să accepte.
        </p>
      </section>

      <section>
        <h2 className="mb-2 text-lg font-semibold">Misiuni cu agent · {shownActive.length}</h2>
        <table className="w-full border-collapse text-sm [&_td]:pr-3 [&_th]:pr-3">
          <thead>
            <tr className="border-b border-[var(--border)] text-left">
              <th className="py-2">Serviciu</th>
              <th className="py-2">Cum se merge</th>
              <th className="py-2">Unde a ajuns</th>
              <th className="py-2">Oraș</th>
              <th className="py-2">Agent</th>
              <th className="py-2">Timp rezervat</th>
            </tr>
          </thead>
          <tbody>
            {shownActive.length === 0 ? (
              <tr>
                <td colSpan={6} className="py-3 text-[var(--text-secondary)]">
                  {activeRead ? "Nicio misiune nu are agent acum." : "Se citește lista…"}
                </td>
              </tr>
            ) : null}
            {shownActive.map((m) => (
              <tr
                key={m.id}
                className="cursor-pointer border-b border-[var(--border)] hover:bg-[var(--surface-card)]"
                onClick={() => openDetail(m.id)}
              >
                <td className="py-2">{serviceLabel(m.service_key)}</td>
                <td className="py-2">
                  <TravelBadge mobility={m.mobility} clientDrives={m.client_drives} />
                </td>
                <td className="py-2">{missionStatusLabel(m.status)}</td>
                <td className="py-2">{m.city}</td>
                <td className="py-2">
                  {m.team.length === 0 ? "—" : null}
                  {/* Each agent of the mission with the number to call
                      them on, when the console says "sună agentul"; on a
                      team, the lead first. A click on a number must not
                      open the mission's details as the rest of the row
                      does. */}
                  {m.team.map((agent, index) => (
                    <span key={`${agent.name}-${index}`} className={index > 0 ? "mt-1 block" : "block"}>
                      {agent.name}
                      {workPhoneCallUrl(agent.phone) ? (
                        <a
                          href={workPhoneCallUrl(agent.phone) ?? undefined}
                          onClick={(event) => event.stopPropagation()}
                          className="block text-xs text-[var(--gold)] underline"
                          aria-label={`Sună-l pe ${agent.name}: ${formatWorkPhone(agent.phone)}`}
                        >
                          {formatWorkPhone(agent.phone)}
                        </a>
                      ) : (
                        <span className="block text-xs text-[var(--text-secondary)]">fără telefon · trece-l în „Agenți”</span>
                      )}
                    </span>
                  ))}
                </td>
                <td className="py-2">
                  {/* The minutes and the reserve come from the same reading
                      (the shell's, when it has one): two clocks on one
                      badge once showed "4 min · peste rezerva plătită". */}
                  {overruns.some((row) => row.id === m.id) || m.minutes_over !== null ? (
                    <span className="rounded-full bg-[var(--danger)] px-3 py-1 text-xs font-semibold text-white">
                      depășit cu {overruns.find((row) => row.id === m.id)?.minutes_over ?? m.minutes_over} min
                      {overruns.some((row) => row.id === m.id && row.past_reserve) ? " · peste rezerva plătită" : ""}
                    </span>
                  ) : m.ends_at !== null ? (
                    <span>
                      până la {m.ends_at} · {m.minutes_left === 1 ? "mai e un minut" : `mai sunt ${m.minutes_left} min`}
                    </span>
                  ) : (
                    <span className="text-[var(--text-secondary)]">protecția nu a început</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="mt-2 text-xs text-[var(--text-secondary)]">
          Apasă pe un rând pentru detalii. De acolo poți închide o misiune care nu mai poate continua sau o poți
          încheia în locul agentului.
        </p>
      </section>

      <section aria-label="Misiuni încheiate azi">
        <h2 className="mb-2 text-lg font-semibold">Încheiate azi · {shownEnded.length}</h2>
        <table className="w-full border-collapse text-sm [&_td]:pr-3 [&_th]:pr-3">
          <thead>
            <tr className="border-b border-[var(--border)] text-left">
              <th className="py-2">La ora</th>
              <th className="py-2">Serviciu</th>
              <th className="py-2">Cum se merge</th>
              <th className="py-2">Oraș</th>
              <th className="py-2">Agent</th>
              <th className="py-2">Cum s-a încheiat</th>
              <th className="py-2">Încasat de pe card</th>
            </tr>
          </thead>
          <tbody>
            {shownEnded.length === 0 ? (
              <tr>
                <td colSpan={7} className="py-3 text-[var(--text-secondary)]">
                  {endedRead ? "Nicio misiune nu s-a încheiat azi." : "Se citește lista…"}
                </td>
              </tr>
            ) : null}
            {shownEnded.map((m) => (
              <tr
                key={m.id}
                className="cursor-pointer border-b border-[var(--border)] hover:bg-[var(--surface-card)]"
                onClick={() => openDetail(m.id)}
              >
                <td className="py-2">
                  {m.ended_at.toLocaleTimeString("ro-RO", {
                    hour: "2-digit",
                    minute: "2-digit",
                    timeZone: DISPATCH_TIME_ZONE,
                  })}
                </td>
                <td className="py-2">{serviceLabel(m.service_key)}</td>
                <td className="py-2">
                  <TravelBadge mobility={m.mobility} clientDrives={m.client_drives} />
                </td>
                <td className="py-2">{m.city}</td>
                <td className="py-2">{m.agent_names.length > 0 ? m.agent_names.join(", ") : "—"}</td>
                <td className="py-2">{OUTCOME_LABEL[m.outcome]}</td>
                <td className="py-2">
                  {m.charged !== null ? (
                    `${formatMoney(m.charged)} lei`
                  ) : (
                    <span className="text-[var(--text-secondary)]">nimic confirmat</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="mt-2 text-xs text-[var(--text-secondary)]">
          De la miezul nopții, ora României. Apasă pe un rând pentru detalii. „Încasat de pe card” e suma confirmată
          de bancă; apare la câteva secunde după încheiere. La o misiune anulată înainte de plată nu e nimic de încasat.
        </p>
      </section>

      <section>
        <h2 className="mb-2 text-lg font-semibold">Rapoarte de incident de la agenți · {incidents.length}</h2>
        {incidents.length === 0 ? (
          <p className="text-sm text-[var(--text-secondary)]">
            {incidentsRead ? "Niciun raport de incident în ultimele 7 zile." : "Se citește lista…"}
          </p>
        ) : (
          <ul className="flex flex-col gap-2">
            {incidents.map((report) => (
              <li key={report.id} className="rounded-md border border-[var(--border)] p-3 text-sm">
                <p>
                  <span className={`font-semibold ${report.severity === "high" ? "text-[var(--danger)]" : ""}`}>
                    {INCIDENT_KIND_LABEL[report.incident_type] ?? report.incident_type}
                  </span>{" "}
                  · gravitate {INCIDENT_SEVERITY_LABEL[report.severity] ?? report.severity} ·{" "}
                  {agentDisplayName(incidentAgentNames[report.agent_id] ?? null, report.agent_id)} · acum{" "}
                  {formatElapsed(report.created_at, now)}
                </p>
                <p className="mt-1 whitespace-pre-line text-[var(--text-secondary)]">{report.description}</p>
                <button
                  onClick={() => openDetail(report.mission_id)}
                  className="mt-2 rounded-md border border-[var(--border)] px-3 py-1 text-xs"
                >
                  Deschide misiunea #{report.mission_id.slice(0, 8)}
                </button>
              </li>
            ))}
          </ul>
        )}
        <p className="mt-2 text-xs text-[var(--text-secondary)]">
          Ce scriu agenții la „Incident”, din timpul misiunii, din ultimele 7 zile. Nu e o alarmă: alarmele sunt la
          „Alerte SOS”.
        </p>
      </section>

      <section>
        <h2 className="mb-2 text-lg font-semibold">Harta: agenți, clienți, misiuni care așteaptă, alerte</h2>
        <DispatcherMap
          height={340}
          markers={mapMarkers}
          emptyMessage="Nimic de pus pe hartă acum: nicio misiune cu loc confirmat și nicio alertă cu poziție."
          onMarkerPress={(marker) => {
            const [kind, ...rest] = marker.id.split(":");
            if (kind === "agent" || kind === "client" || kind === "wait" || kind === "sos") {
              setPicked({ kind, id: rest.join(":") });
            }
          }}
        />
        <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-[var(--text-secondary)]" aria-label="Ce înseamnă culorile">
          {MAP_LEGEND.map((item) => (
            <li key={item.text} className="flex items-center gap-1.5">
              <span
                aria-hidden
                className="inline-block h-3 w-3 rounded-full"
                style={item.ring ? { border: `3px solid ${item.color}` } : { backgroundColor: item.color, border: "1px solid #0B0C0E" }}
              />
              {item.text}
            </li>
          ))}
        </ul>
        {/* Who the pressed mark is, and the way to its mission or alert. */}
        <div className="mt-2 min-h-10 rounded-md border border-[var(--border)] px-3 py-2 text-sm" aria-live="polite">
          {pickedActive && picked ? (
            <span>
              <span className="font-semibold">
                {picked.kind === "agent" ? (pickedActive.agent_name ?? "Agent") : "Locul clientului"}
              </span>{" "}
              · {serviceLabel(pickedActive.service_key)}, {travelLabel(pickedActive.mobility, pickedActive.client_drives).text} ·{" "}
              {missionStatusLabel(pickedActive.status)}
              {picked.kind === "client" && pickedActive.agent_name ? ` · agent: ${pickedActive.agent_name}` : ""}{" "}
              <button onClick={() => openDetail(pickedActive.id)} className="ml-2 rounded-md border border-[var(--border)] px-3 py-1 text-xs">
                Deschide misiunea
              </button>
            </span>
          ) : pickedWaiting ? (
            <span>
              <span className="font-semibold">Misiune care așteaptă un agent</span> · {serviceLabel(pickedWaiting.service_key)},{" "}
              {travelLabel(pickedWaiting.mobility, pickedWaiting.client_drives).text} · așteaptă de {formatElapsed(pickedWaiting.created_at, now)}{" "}
              <button onClick={() => openDetail(pickedWaiting.id)} className="ml-2 rounded-md border border-[var(--border)] px-3 py-1 text-xs">
                Deschide misiunea
              </button>
            </span>
          ) : pickedAlert ? (
            <span>
              <span className="font-semibold text-[var(--danger)]">Alertă SOS</span> · de {formatElapsed(pickedAlert.created_at, now)}{" "}
              <button onClick={onOpenSos} className="ml-2 rounded-md border border-[var(--danger)] px-3 py-1 text-xs">
                Deschide alertele
              </button>
            </span>
          ) : (
            <span className="text-[var(--text-secondary)]">Apasă pe un punct de pe hartă ca să vezi cine e.</span>
          )}
        </div>
      </section>

      {detailId ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-6"
          onClick={() => setDetailId(null)}
        >
          <div
            className="max-h-[80vh] w-full max-w-lg overflow-y-auto rounded-lg border border-[var(--border)] bg-[var(--surface-card)] p-6"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-4 flex items-center justify-between">
              <h3 className="text-lg font-semibold">Detalii misiune</h3>
              <button onClick={() => setDetailId(null)} className="text-[var(--text-secondary)]">
                ✕
              </button>
            </div>
            {!detail ? (
              <p className="text-sm text-[var(--text-secondary)]">Se încarcă…</p>
            ) : (
              <div className="flex flex-col gap-2 text-sm">
                <p>
                  <span className="text-[var(--text-secondary)]">Stare:</span> {missionStatusLabel(detail.status)}
                </p>
                {/* The code, for a client who cannot see it in the app. The
                    agent is given only its first two digits and must hear
                    the last two from the client: read to the agent, the
                    whole code would let protection start without the
                    client (founder, 2026-12-23). */}
                {CODE_STATUSES.includes(detail.status) ? (
                  <div className="rounded border border-[var(--border)] p-2">
                    <p>
                      <span className="text-[var(--text-secondary)]">Codul misiunii:</span>{" "}
                      {detail.code === null ? (
                        "nu a putut fi citit"
                      ) : codeShown ? (
                        <span className="font-mono text-base font-semibold tracking-widest text-[var(--gold)]">
                          {detail.code.slice(0, 2)} · {detail.code.slice(2)}
                        </span>
                      ) : (
                        "ascuns"
                      )}{" "}
                      {detail.code !== null ? (
                        <button
                          onClick={() => setCodeShown((shown) => !shown)}
                          className="ml-1 rounded-md border border-[var(--border)] px-2 py-0.5 text-xs"
                        >
                          {codeShown ? "Ascunde codul" : "Arată codul"}
                        </button>
                      ) : null}
                    </p>
                    <p className="mt-1 text-xs text-[var(--text-secondary)]">
                      Agentul îi spune clientului primele două cifre, clientul îi spune agentului ultimele două. Citește
                      codul doar clientului, dacă nu și-l vede în aplicație și ești sigur că vorbești cu el. Agentului
                      nu i-l spui niciodată: fără cifrele clientului nu poate porni protecția.
                    </p>
                  </div>
                ) : null}
                {detailOverrun ? (
                  <p role="alert" className="rounded border border-[var(--danger)] p-2 text-[var(--danger)]">
                    {detailOverrun.past_reserve
                      ? `Timpul rezervat s-a încheiat de ${detailOverrun.minutes_over} min și rezerva plătită s-a terminat: timpul de acum nu mai poate fi încasat. Sună agentul. Dacă clientul nu prelungește din aplicație și e în siguranță, încheie misiunea mai jos, la „Protecția se oprește aici”.`
                      : `Timpul rezervat s-a încheiat de ${detailOverrun.minutes_over} min. Sună agentul: clientul prelungește din aplicație sau misiunea se încheie. Din rezerva plătită ${
                          detailOverrun.reserve_minutes_left === 1
                            ? "mai e un minut"
                            : `mai sunt ${detailOverrun.reserve_minutes_left} min`
                        }.`}
                  </p>
                ) : null}
                <p>
                  <span className="text-[var(--text-secondary)]">Client:</span>{" "}
                  {detail.client_name ?? "—"} · nivel verificare {detail.verification_level ?? "?"}
                </p>
                {/* Who to call when the console says "sună agentul":
                    the number is here, where it is said. */}
                {detail.agents.length > 0 ? (
                  <p>
                    <span className="text-[var(--text-secondary)]">{detail.agents.length === 1 ? "Agent:" : "Agenți:"}</span>{" "}
                    {detail.agents.map((agent, index) => (
                      <span key={`${agent.name}-${index}`}>
                        {index > 0 ? "; " : ""}
                        {agent.name} ·{" "}
                        {workPhoneCallUrl(agent.phone) ? (
                          <a
                            href={workPhoneCallUrl(agent.phone) ?? undefined}
                            className="text-[var(--gold)] underline"
                            aria-label={`Sună-l pe ${agent.name}: ${formatWorkPhone(agent.phone)}`}
                          >
                            {formatWorkPhone(agent.phone)}
                          </a>
                        ) : (
                          <span className="text-[var(--text-secondary)]">fără telefon</span>
                        )}
                      </span>
                    ))}
                  </p>
                ) : null}
                {detail.protected_person_name ? (
                  <p>
                    <span className="text-[var(--text-secondary)]">Persoana protejată:</span>{" "}
                    {detail.protected_person_name}
                    {detail.protected_person_relation && detail.protected_person_relation !== "self"
                      ? ` (${personRelationLabel(detail.protected_person_relation)})`
                      : ""}
                  </p>
                ) : null}
                {/* The way to school entered the pilot on 2026-12-17:
                    the dispatcher must see a child before choosing the
                    agent. */}
                {isChildRelation(detail.protected_person_relation) ? (
                  <p className="font-semibold text-[var(--warn)]">
                    Misiune pentru un copil. Trimite doar un agent desemnat pentru minori. În mașina PROTEGO, doar
                    copii peste 135 cm. Un adult predă copilul și un adult îl primește.
                  </p>
                ) : null}
                <p>
                  <span className="text-[var(--text-secondary)]">Persoane protejate:</span> {detail.party_size} ·{" "}
                  <span className="text-[var(--text-secondary)]">agenți ceruți:</span> {detail.agent_count}
                  {detail.agent_count > 1 && queue.some((row) => row.id === detailId)
                    ? ` · au acceptat: ${Math.min(
                        queue.find((row) => row.id === detailId)?.accepted_agent_ids.length ?? 0,
                        detail.agent_count
                      )} din ${detail.agent_count} (misiunea pornește când e echipa completă)`
                    : ""}
                </p>
                {paidAddons(detail).length > 0 ? (
                  <p>
                    <span className="text-[var(--text-secondary)]">Servicii în plus plătite:</span>{" "}
                    {paidAddons(detail).join(" · ")}
                  </p>
                ) : null}
                <p>
                  <span className="text-[var(--text-secondary)]">Preluare:</span> {detail.pickup_address ?? "—"}
                  {detail.pickup_details ? ` · ${detail.pickup_details}` : ""}
                  {detail.pickup_lat !== null && detail.pickup_lng !== null ? (
                    <>
                      {" · "}
                      {/* The pin the client confirmed. Opens Google Maps on that
                          point, so the dispatcher can talk an agent to the door. */}
                      <a
                        className="underline text-[var(--gold)]"
                        href={`https://www.google.com/maps/search/?api=1&query=${detail.pickup_lat}%2C${detail.pickup_lng}`}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        punctul exact pe hartă
                      </a>
                    </>
                  ) : null}
                </p>
                {detail.destination_address ? (
                  <p>
                    <span className="text-[var(--text-secondary)]">Destinație:</span> {detail.destination_address}
                    {detail.destination_details ? ` · ${detail.destination_details}` : ""}
                    {detail.distance_km ? ` · ${detail.distance_km} km` : ""}
                  </p>
                ) : null}
                <p>
                  <span className="text-[var(--text-secondary)]">Preț estimat:</span>{" "}
                  {detail.quote_total !== null ? `${formatMoney(detail.quote_total)} lei` : "—"}
                </p>
                <p>
                  <span className="text-[var(--text-secondary)]">Programare:</span>{" "}
                  {detail.scheduled_at
                    ? new Date(detail.scheduled_at).toLocaleString("ro-RO", {
                        dateStyle: "short",
                        timeStyle: "short",
                        timeZone: DISPATCH_TIME_ZONE,
                      })
                    : "acum"}
                </p>
                <p>
                  <span className="text-[var(--text-secondary)]">Mobilitate:</span> {mobilityLabel(detail.mobility)}
                  {whoDrives(detail.mobility, detail.client_drives) === "agent"
                    ? " · conduce agentul"
                    : whoDrives(detail.mobility, detail.client_drives) === "client"
                      ? " · conduce clientul"
                      : ""}
                  {/* Protect Ride no longer asks for a dress code or an agent
                      preference, so the stored defaults are not shown as if
                      the client had chosen them. */}
                  {detail.service_key === "protect_ride" ? null : (
                    <>
                      {" "}
                      · <span className="text-[var(--text-secondary)]">Ținută:</span> {dressCodeLabel(detail.dress_code)} ·{" "}
                      <span className="text-[var(--text-secondary)]">Preferință agent:</span>{" "}
                      {agentPreferenceLabel(detail.agent_preference)}
                    </>
                  )}
                </p>
                <p>
                  <span className="text-[var(--text-secondary)]">Context:</span>{" "}
                  {detail.context_threat_known === null
                    ? "fără răspuns la întrebarea despre amenințare"
                    : detail.context_threat_known
                      ? "amenințare cunoscută"
                      : "fără amenințare cunoscută"}
                  {detail.context_kind ? ` · ${contextKindLabel(detail.context_kind)}` : ""}
                </p>
                {detail.context_details ? (
                  <p className="rounded border border-[var(--border)] p-2 text-xs text-[var(--text-secondary)]">
                    {detail.context_details}
                  </p>
                ) : null}

                {CLOSABLE_STATUSES.includes(detail.status) ? (
                  <div className="mt-3 flex flex-col gap-2 border-t border-[var(--border)] pt-3">
                    <p className="font-semibold">Misiunea nu mai poate continua?</p>
                    <p className="text-xs text-[var(--text-secondary)]">
                      Alege cauza. De ea depinde cine plătește.
                    </p>
                    {closeCauseOptions(detail.status).map((option) => (
                      <label
                        key={option.cause}
                        className={`flex cursor-pointer gap-2 rounded border p-2 ${
                          closeCause === option.cause ? "border-[var(--gold)]" : "border-[var(--border)]"
                        }`}
                      >
                        <input
                          type="radio"
                          name="close-cause"
                          className="mt-1"
                          checked={closeCause === option.cause}
                          onChange={() => {
                            setCloseCause(option.cause);
                            setCloseMessage(null);
                          }}
                        />
                        <span>
                          <span className="block text-sm font-semibold">{option.title}</span>
                          <span className="block text-xs text-[var(--text-secondary)]">{option.description}</span>
                        </span>
                      </label>
                    ))}
                    {closeCause && closeCause !== "stopped" ? (
                      <p className="rounded border border-[var(--border-gold)] p-2 text-sm">
                        {shownClosePreview ? closePreviewSentence(shownClosePreview) : "Se calculează sumele…"}
                      </p>
                    ) : null}
                    <textarea
                      className="min-h-[64px] rounded border border-[var(--border)] bg-transparent p-2 text-sm"
                      placeholder="Motivul, pe scurt (de exemplu: clientul nu a apărut și nu răspunde la telefon)"
                      value={closeReason}
                      onChange={(e) => setCloseReason(e.target.value)}
                      maxLength={500}
                    />
                    {closeMessage ? <p className="text-xs text-[var(--danger)]">{closeMessage}</p> : null}
                    <button
                      onClick={() => confirmClose(detailId)}
                      disabled={closeBusy}
                      className={
                        closeCause === "stopped"
                          ? "rounded-md bg-[var(--gold)] px-3 py-2 text-sm font-semibold text-[var(--text-on-gold)] disabled:opacity-50"
                          : "rounded-md border border-[var(--danger)] px-3 py-2 text-sm font-semibold text-[var(--danger)] disabled:opacity-50"
                      }
                    >
                      {closeBusy
                        ? "Se lucrează…"
                        : closeCause === "stopped"
                          ? "Încheie misiunea (se încasează timpul folosit)"
                          : "Închide misiunea"}
                    </button>
                    <p className="text-xs text-[var(--text-secondary)]">Motivul și cauza rămân în jurnal.</p>
                  </div>
                ) : null}
              </div>
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------------------
// SOS console

interface SosEventRow {
  id: string;
  source: string;
  event_type: string;
  status: string;
  triggered_by: string | null;
  mission_id: string | null;
  lat: number | null;
  lng: number | null;
  protocol_steps: Record<string, boolean>;
  journal: string | null;
  created_at: string;
}

/** Who raised an alert and, for a mission alert, which mission: what a
 * dispatcher needs when the alert came without a position. */
interface SosContext {
  eventId: string;
  raisedBy: string | null;
  raisedByRole: string | null;
  mission: {
    status: string;
    client_name: string | null;
    agent_names: string[];
    pickup_address: string | null;
    pickup_details: string | null;
    pickup_lat: number | null;
    pickup_lng: number | null;
    destination_address: string | null;
  } | null;
}

const SOS_ROLE_LABEL: Record<string, string> = { client: "client", agent: "agent" };
const SOS_MISSION_STATUS_LABEL: Record<string, string> = {
  assigned: "agent confirmat, încă neplecat",
  enroute: "agentul e pe drum spre client",
  arrived: "agentul a ajuns la client",
  active: "protecție activă",
  done: "încheiată",
};

function SosTab() {
  const supabase = createClient();
  const [events, setEvents] = useState<SosEventRow[]>([]);
  // "No open alert" is said only once the server has answered; an
  // answer that does not arrive leaves the list as it was.
  const [eventsRead, setEventsRead] = useState(false);
  const [resolvedToday, setResolvedToday] = useState(0);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  // The journal being written, kept with the alert it is for: one text
  // box used to serve every alert, so a journal begun for one alert
  // showed under the next one picked.
  const [journalDrafts, setJournalDrafts] = useState<Record<string, string>>({});
  const [message, setMessage] = useState<string | null>(null);
  const [now, setNow] = useState(() => new Date());
  const [context, setContext] = useState<SosContext | null>(null);
  // Who raised each alert, for the list: the name was shown only after
  // an alert had been opened. Asked once per person.
  const [raisedByNames, setRaisedByNames] = useState<Record<string, string | null>>({});
  const askedNames = useRef<Set<string>>(new Set());

  useEffect(() => {
    const interval = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(interval);
  }, []);

  async function load() {
    const { data, error } = await supabase
      .from("shield_events")
      .select("id, source, event_type, status, triggered_by, mission_id, lat, lng, protocol_steps, journal, created_at")
      .in("status", ["open", "acknowledged"])
      .order("created_at", { ascending: false });
    if (error) return;
    const rows = (data ?? []) as unknown as SosEventRow[];
    // A new alert is announced by the console's shell, on any tab.
    setEvents(rows);
    setEventsRead(true);

    const unknownPeople = Array.from(
      new Set(rows.map((row) => row.triggered_by).filter((id): id is string => id !== null))
    ).filter((id) => !askedNames.current.has(id));
    if (unknownPeople.length > 0) {
      const { data: people } = await supabase.from("profiles").select("id, full_name").in("id", unknownPeople);
      if (people) {
        for (const id of unknownPeople) askedNames.current.add(id);
        setRaisedByNames((prev) => ({
          ...prev,
          ...Object.fromEntries(
            unknownPeople.map((id) => [id, people.find((person) => person.id === id)?.full_name ?? null])
          ),
        }));
      }
    }

    const startOfDay = new Date();
    startOfDay.setHours(0, 0, 0, 0);
    const { count } = await supabase
      .from("shield_events")
      .select("id", { count: "exact", head: true })
      .eq("status", "resolved")
      .gte("resolved_at", startOfDay.toISOString());
    setResolvedToday(count ?? 0);
  }

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
    const interval = setInterval(load, 5000);
    return () => clearInterval(interval);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // The alert on screen: the one the dispatcher picked, while it is
  // still open; otherwise the newest alert nobody has taken yet. The tab
  // used to open on "pick an alert from the list" with someone waiting.
  const selected =
    events.find((e) => e.id === selectedId) ?? events.find((e) => e.status === "open") ?? events[0] ?? null;
  const journalDraft = selected ? (journalDrafts[selected.id] ?? "") : "";

  // Who raised the selected alert and, for a mission alert, the mission
  // itself: its stage, the meeting point and the people on it. A mission
  // alert raised before client and agent have met often comes without a
  // position (2026-12-18); the addresses are then what there is to go on.
  const selectedEventId = selected?.id ?? null;
  const selectedRaisedBy = selected?.triggered_by ?? null;
  const selectedMissionId = selected?.mission_id ?? null;
  useEffect(() => {
    if (!selectedEventId) return;
    let cancelled = false;
    (async () => {
      const { data: who } = selectedRaisedBy
        ? await supabase.from("profiles").select("full_name, role").eq("id", selectedRaisedBy).maybeSingle()
        : { data: null };
      let mission: SosContext["mission"] = null;
      if (selectedMissionId) {
        const { data: m } = await supabase
          .from("missions")
          .select("status, client_id, pickup_address, pickup_details, pickup_lat, pickup_lng, destination_address")
          .eq("id", selectedMissionId)
          .maybeSingle();
        if (m) {
          const [{ data: client }, { data: agents }] = await Promise.all([
            supabase.from("profiles").select("full_name").eq("id", m.client_id).maybeSingle(),
            supabase.rpc("client_mission_agents", { p_mission_id: selectedMissionId }),
          ]);
          mission = {
            status: m.status,
            client_name: client?.full_name ?? null,
            agent_names: (agents ?? []).map((agent) => agent.agent_name).filter((name): name is string => Boolean(name)),
            pickup_address: m.pickup_address,
            pickup_details: m.pickup_details,
            pickup_lat: m.pickup_lat,
            pickup_lng: m.pickup_lng,
            destination_address: m.destination_address,
          };
        }
      }
      if (!cancelled) {
        setContext({
          eventId: selectedEventId,
          raisedBy: who?.full_name ?? null,
          raisedByRole: who?.role ?? null,
          mission,
        });
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedEventId, selectedRaisedBy, selectedMissionId]);
  const selectedContext = context && context.eventId === selectedEventId ? context : null;

  async function acknowledge(id: string) {
    const { error } = await supabase.rpc("acknowledge_sos", { p_event_id: id });
    setMessage(error ? error.message : null);
    await load();
  }

  async function callNow(event: SosEventRow) {
    const { data } = await supabase.auth.getUser();
    if (!data.user) return;
    await supabase.from("call_intents").insert({
      shield_event_id: event.id,
      mission_id: event.mission_id,
      initiated_by: data.user.id,
      purpose: "sos_call",
    });
    setMessage("Apel înregistrat.");
  }

  async function toggleStep(event: SosEventRow, step: string) {
    const { error } = await supabase.rpc("update_sos_protocol_step", {
      p_event_id: event.id,
      p_step: step,
      p_value: !event.protocol_steps[step],
    });
    if (error) setMessage(error.message);
    await load();
  }

  async function resolve(event: SosEventRow) {
    const { error } = await supabase.rpc("resolve_sos", { p_event_id: event.id, p_journal: journalDraft });
    if (error) {
      setMessage(error.message);
      return;
    }
    setMessage(null);
    setSelectedId(null);
    setJournalDrafts((prev) => Object.fromEntries(Object.entries(prev).filter(([id]) => id !== event.id)));
    await load();
  }

  const allStepsChecked = selected ? SOS_PROTOCOL_STEPS.every((s) => selected.protocol_steps[s]) : false;

  return (
    <div className="grid grid-cols-1 gap-6 md:grid-cols-3">
      <section className="md:col-span-1">
        <p className="mb-3 text-sm text-[var(--text-secondary)]">
          Alerte deschise · {events.length} · Rezolvate azi · {resolvedToday}
        </p>
        <p className="mb-3 text-xs text-[var(--text-secondary)]">
          Ținta: primul contact în mai puțin de un minut. La fel pentru oricine, cu sau fără misiune plătită.
        </p>
        {events.length === 0 ? (
          <p className="text-sm text-[var(--text-secondary)]">
            {eventsRead ? "Nicio alertă deschisă." : "Se citesc alertele…"}
          </p>
        ) : null}
        <ul className="flex flex-col gap-2">
          {events.map((event) => (
            <li key={event.id}>
              <button
                onClick={() => setSelectedId(event.id)}
                className={`w-full rounded-md border px-3 py-2 text-left text-sm ${
                  selected?.id === event.id ? "border-[var(--gold)]" : "border-[var(--border)]"
                }`}
              >
                <span className="font-semibold text-[var(--danger)]">
                  {SOS_KIND_LABEL[event.event_type] ?? event.event_type}
                </span>{" "}
                · {SOS_STATUS_LABEL[event.status] ?? event.status}
                {event.mission_id ? ` · în misiunea #${event.mission_id.slice(0, 8)}` : " · din Shield, fără misiune"}
                <br />
                <span className="text-xs text-[var(--text-secondary)]">
                  {event.triggered_by ? `${raisedByNames[event.triggered_by] ?? "nume necunoscut"} · ` : ""}
                  de {formatElapsed(event.created_at, now)}
                </span>
              </button>
            </li>
          ))}
        </ul>
      </section>

      <section className="md:col-span-2">
        {!selected ? (
          eventsRead ? (
            <p className="text-sm text-[var(--text-secondary)]">
              Când cineva apasă SOS, alerta apare aici singură, cu locul, cine a trimis-o și pașii de urmat.
            </p>
          ) : null
        ) : (
          <div className="flex flex-col gap-4">
            {/* P3 QA fix: this used to be raw "Locație: lat, lng" text —
                no map at all, even though DispatcherMap already supports
                an "sos" marker kind for exactly this. */}
            <DispatcherMap
              height={200}
              markers={
                selected.lat !== null && selected.lng !== null
                  ? [{ id: selected.id, kind: "sos", lat: selected.lat, lng: selected.lng, label: "Locație SOS" }]
                  : []
              }
              emptyMessage="Nicio locație raportată pentru această alertă."
            />
            <p className="text-xs text-[var(--text-secondary)]">
              Locație: {selected.lat ?? "—"}, {selected.lng ?? "—"}
            </p>

            {/* Who and which mission. Without a position this is what
                the dispatcher has to go on. */}
            {selectedContext ? (
              <div className="rounded-md border border-[var(--border)] p-3 text-sm">
                <p>
                  <span className="text-[var(--text-secondary)]">Alertă trimisă de:</span>{" "}
                  {selectedContext.raisedBy ?? "nume necunoscut"}
                  {selectedContext.raisedByRole && SOS_ROLE_LABEL[selectedContext.raisedByRole]
                    ? ` (${SOS_ROLE_LABEL[selectedContext.raisedByRole]})`
                    : ""}
                </p>
                {selectedContext.mission ? (
                  <>
                    <p>
                      <span className="text-[var(--text-secondary)]">Misiunea:</span>{" "}
                      {SOS_MISSION_STATUS_LABEL[selectedContext.mission.status] ?? selectedContext.mission.status}
                    </p>
                    <p>
                      <span className="text-[var(--text-secondary)]">Client:</span>{" "}
                      {selectedContext.mission.client_name ?? "—"}
                      {" · "}
                      <span className="text-[var(--text-secondary)]">Agent:</span>{" "}
                      {selectedContext.mission.agent_names.length > 0
                        ? selectedContext.mission.agent_names.join(", ")
                        : "—"}
                    </p>
                    <p>
                      <span className="text-[var(--text-secondary)]">Preluare:</span>{" "}
                      {selectedContext.mission.pickup_address ?? "—"}
                      {selectedContext.mission.pickup_details ? ` · ${selectedContext.mission.pickup_details}` : ""}
                      {selectedContext.mission.pickup_lat !== null && selectedContext.mission.pickup_lng !== null ? (
                        <>
                          {" · "}
                          <a
                            className="underline text-[var(--gold)]"
                            href={`https://www.google.com/maps/search/?api=1&query=${selectedContext.mission.pickup_lat}%2C${selectedContext.mission.pickup_lng}`}
                            target="_blank"
                            rel="noopener noreferrer"
                          >
                            punctul exact pe hartă
                          </a>
                        </>
                      ) : null}
                    </p>
                    {selectedContext.mission.destination_address ? (
                      <p>
                        <span className="text-[var(--text-secondary)]">Destinație:</span>{" "}
                        {selectedContext.mission.destination_address}
                      </p>
                    ) : null}
                    {selected.lat === null && ["enroute", "arrived"].includes(selectedContext.mission.status) ? (
                      <p className="mt-1 text-xs text-[var(--text-secondary)]">
                        Alerta a venit fără poziție: clientul și agentul nu s-au întâlnit încă, iar telefonul
                        clientului nu și-a dat locația. Clientul ar trebui să fie la punctul de preluare.
                      </p>
                    ) : null}
                  </>
                ) : null}
              </div>
            ) : null}

            {message ? <p className="text-sm text-[var(--gold)]">{message}</p> : null}

            {selected.status === "open" ? (
              <button
                onClick={() => acknowledge(selected.id)}
                className="rounded-md bg-[var(--gold)] px-4 py-2 text-sm font-semibold text-[var(--text-on-gold)]"
              >
                Preia alerta
              </button>
            ) : null}

            <button
              onClick={() => callNow(selected)}
              className="rounded-md border border-[var(--gold)] px-4 py-2 text-sm font-semibold text-[var(--gold)]"
            >
              Sună acum
            </button>

            <div>
              <p className="mb-2 text-sm font-semibold">Protocol — pas cu pas</p>
              {(["p1", "p2", "p3", "p4"] as const).map((step, i) => (
                <label key={step} className="mb-1 flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={Boolean(selected.protocol_steps[step])}
                    onChange={() => toggleStep(selected, step)}
                  />
                  {i + 1}. {["Sună utilizatorul", "Evaluează situația", "Escaladează", "Rămâi pe fir până la siguranță"][i]}
                </label>
              ))}
            </div>

            <textarea
              className="min-h-24 rounded border border-[var(--border)] bg-[var(--surface-card)] p-2 text-sm"
              placeholder="Jurnalizare — obligatorie înainte de închidere"
              value={journalDraft}
              onChange={(e) => setJournalDrafts((prev) => ({ ...prev, [selected.id]: e.target.value }))}
            />

            <button
              onClick={() => resolve(selected)}
              disabled={!allStepsChecked || journalDraft.trim().length === 0 || selected.status !== "acknowledged"}
              className="rounded-md bg-[var(--ok)] px-4 py-2 text-sm font-semibold text-black disabled:opacity-40"
            >
              Închide alerta — utilizator în siguranță
            </button>
            <p className="text-xs text-[var(--text-secondary)]">
              Butonul se activează doar cu toți pașii bifați + jurnal completat. Nimic nu se închide nejurnalizat.
            </p>
          </div>
        )}
      </section>
    </div>
  );
}

// ---------------------------------------------------------------------------
// High-risk queue

interface HighRiskRow {
  id: string;
  city: string;
  client_id: string;
  client_name: string | null;
  verification_level: number | null;
  call_logged: boolean;
}

function HighRiskTab() {
  const supabase = createClient();
  const [rows, setRows] = useState<HighRiskRow[]>([]);
  // As on the other tabs: "none" is said only once the server has answered.
  const [rowsRead, setRowsRead] = useState(false);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [message, setMessage] = useState<string | null>(null);

  async function load() {
    const { data: missions, error } = await supabase
      .from("missions")
      .select("id, city, client_id")
      .eq("status", "review");
    if (error) return;
    const result: HighRiskRow[] = [];
    for (const m of missions ?? []) {
      const { data: profile } = await supabase
        .from("profiles")
        .select("full_name, verification_level")
        .eq("id", m.client_id)
        .single();
      const { count } = await supabase
        .from("call_intents")
        .select("id", { count: "exact", head: true })
        .eq("mission_id", m.id)
        .eq("purpose", "high_risk_review_call");
      result.push({
        id: m.id,
        city: m.city,
        client_id: m.client_id,
        client_name: profile?.full_name ?? null,
        verification_level: profile?.verification_level ?? null,
        call_logged: (count ?? 0) > 0,
      });
    }
    setRows(result);
    setRowsRead(true);
  }

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function logCall(row: HighRiskRow) {
    const { data } = await supabase.auth.getUser();
    if (!data.user) return;
    await supabase.from("call_intents").insert({
      mission_id: row.id,
      initiated_by: data.user.id,
      target_user_id: row.client_id,
      purpose: "high_risk_review_call",
    });
    await load();
  }

  async function requestInfo(row: HighRiskRow) {
    const { error } = await supabase.rpc("request_more_info", { p_mission_id: row.id, p_note: notes[row.id] ?? "" });
    setMessage(error ? error.message : "Solicitare trimisă.");
  }

  async function confirmMission(row: HighRiskRow) {
    const { error } = await supabase.from("missions").update({ status: "confirmed" }).eq("id", row.id);
    if (error) {
      setMessage(error.message);
      return;
    }
    setMessage(null);
    await load();
  }

  async function declineMission(row: HighRiskRow) {
    const { error } = await supabase.from("missions").update({ status: "cancelled_dispatcher" }).eq("id", row.id);
    setMessage(error ? error.message : null);
    await load();
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="rounded-md border border-[var(--gold)] p-4">
        <p className="font-semibold">Confirmare exclusiv umană — regulă absolută</p>
        <p className="text-sm text-[var(--text-secondary)]">
          Fiecare misiune se deschide și se decide individual, după apel cu clientul. Nu există selecție multiplă și
          nu există „aprobă tot”. Clientul vede „în verificare” — niciodată o eroare.
        </p>
      </div>

      {message ? <p className="text-sm text-[var(--gold)]">{message}</p> : null}

      {rows.map((row) => {
        const verified = (row.verification_level ?? 0) >= 2;
        return (
        <div key={row.id} className="rounded-md border border-[var(--border)] p-4">
          <p className="font-semibold">
            {row.client_name ?? row.client_id} · {row.city} · nivel {row.verification_level ?? "?"}
          </p>
          <p className="mb-2 text-xs text-[var(--text-secondary)]">
            Verificare nivel 2 obligatorie înainte de orice confirmare. Fără apel + CI verificat, misiunea rămâne „în
            verificare”.
          </p>
          {/* P3 QA fix (founder): "a visible flow hint on high-risk items
              (call -> verify -> confirm)" — the Confirm button was
              already gated on call_logged + verification_level, but
              nothing on screen showed the required order or which step
              was still missing. */}
          <div className="mb-2 flex items-center gap-2 text-xs">
            <span className={row.call_logged ? "text-[var(--ok)]" : "text-[var(--text-secondary)]"}>
              {row.call_logged ? "✓" : "1."} Apel
            </span>
            <span className="text-[var(--text-secondary)]">→</span>
            <span className={verified ? "text-[var(--ok)]" : "text-[var(--text-secondary)]"}>
              {verified ? "✓" : "2."} Verificare nivel 2
            </span>
            <span className="text-[var(--text-secondary)]">→</span>
            <span className={row.call_logged && verified ? "text-[var(--gold)]" : "text-[var(--text-secondary)]"}>
              3. Confirmare
            </span>
          </div>
          <div className="mb-2 flex gap-2">
            <button
              onClick={() => logCall(row)}
              className="rounded-md border border-[var(--gold)] px-3 py-1 text-xs font-semibold text-[var(--gold)]"
            >
              {row.call_logged ? "Apel înregistrat ✓" : "Sună clientul"}
            </button>
          </div>
          <input
            className="mb-2 w-full rounded border border-[var(--border)] bg-[var(--surface-card)] px-2 py-1 text-sm"
            placeholder="Notă pentru cererea de informații suplimentare"
            value={notes[row.id] ?? ""}
            onChange={(e) => setNotes((prev) => ({ ...prev, [row.id]: e.target.value }))}
          />
          <div className="flex gap-2">
            <button onClick={() => requestInfo(row)} className="rounded-md border border-[var(--border)] px-3 py-1 text-xs">
              Cere informații suplimentare
            </button>
            <button
              onClick={() => confirmMission(row)}
              disabled={!row.call_logged || (row.verification_level ?? 0) < 2}
              className="rounded-md bg-[var(--gold)] px-3 py-1 text-xs font-semibold text-[var(--text-on-gold)] disabled:opacity-40"
            >
              Confirm misiunea — decizie proprie
            </button>
            <button onClick={() => declineMission(row)} className="rounded-md border border-[var(--danger)] px-3 py-1 text-xs text-[var(--danger)]">
              Nu putem prelua
            </button>
          </div>
        </div>
        );
      })}

      {rows.length === 0 ? (
        <p className="text-sm text-[var(--text-secondary)]">
          {rowsRead ? "Nicio misiune în verificare." : "Se citește lista…"}
        </p>
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Shift handover

/** A shift handover as the server keeps it (shift_handovers). */
interface HandoverRecord {
  id: string;
  created_at: string;
  note: string | null;
  dispatcher_id: string;
  active_mission_ids: string[];
  unresolved_sos_ids: string[];
  pending_high_risk_mission_ids: string[];
}

/** "0 misiuni …", "o misiune …", "3 misiuni …", "24 de misiuni …": a count as it is said in Romanian. */
function handoverCount(count: number, one: string, many: string): string {
  if (count === 1) return one;
  if (count === 0) return `0 ${many}`;
  return count % 100 >= 20 || count % 100 === 0 ? `${count} de ${many}` : `${count} ${many}`;
}

function HandoverTab() {
  const supabase = createClient();
  const [note, setNote] = useState("");
  const [preview, setPreview] = useState({ active: 0, sos: 0, risk: 0 });
  const [message, setMessage] = useState<string | null>(null);
  const [history, setHistory] = useState<HandoverRecord[]>([]);
  const [historyRead, setHistoryRead] = useState(false);
  const [names, setNames] = useState<Record<string, string | null>>({});

  async function load() {
    const [{ count: active }, { count: sos }, { count: risk }, { data: past }] = await Promise.all([
      supabase.from("missions").select("id", { count: "exact", head: true }).in("status", ["assigned", "enroute", "arrived", "active"]),
      supabase.from("shield_events").select("id", { count: "exact", head: true }).in("status", ["open", "acknowledged"]),
      supabase.from("missions").select("id", { count: "exact", head: true }).eq("status", "review"),
      supabase
        .from("shift_handovers")
        .select("id, created_at, note, dispatcher_id, active_mission_ids, unresolved_sos_ids, pending_high_risk_mission_ids")
        .order("created_at", { ascending: false })
        .limit(10),
    ]);
    setPreview({ active: active ?? 0, sos: sos ?? 0, risk: risk ?? 0 });
    // An answer that does not arrive leaves the list as it was.
    if (!past) return;
    setHistory(past);
    setHistoryRead(true);
    const dispatcherIds = Array.from(new Set(past.map((row) => row.dispatcher_id)));
    if (dispatcherIds.length > 0) {
      const { data: people } = await supabase.from("profiles").select("id, full_name").in("id", dispatcherIds);
      if (people) setNames(Object.fromEntries(people.map((person) => [person.id, person.full_name])));
    }
  }

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function submit() {
    const { error } = await supabase.rpc("create_shift_handover", { p_note: note || undefined });
    if (error) {
      setMessage(error.message);
      return;
    }
    setMessage("Tura a fost predată — sumar jurnalizat.");
    setNote("");
    await load();
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-3 gap-4 text-center">
        <div className="rounded-md border border-[var(--border)] p-4">
          <p className="text-2xl font-bold">{preview.active}</p>
          <p className="text-xs text-[var(--text-secondary)]">Misiuni active la predare</p>
        </div>
        <div className="rounded-md border border-[var(--border)] p-4">
          <p className="text-2xl font-bold">{preview.sos}</p>
          <p className="text-xs text-[var(--text-secondary)]">SOS nerezolvate</p>
        </div>
        <div className="rounded-md border border-[var(--border)] p-4">
          <p className="text-2xl font-bold">{preview.risk}</p>
          <p className="text-xs text-[var(--text-secondary)]">Risc ridicat în așteptare</p>
        </div>
      </div>

      <textarea
        className="min-h-24 rounded border border-[var(--border)] bg-[var(--surface-card)] p-2 text-sm"
        placeholder="Nota ta pentru următorul dispecer"
        value={note}
        onChange={(e) => setNote(e.target.value)}
      />

      {message ? <p className="text-sm text-[var(--gold)]">{message}</p> : null}

      <button onClick={submit} className="rounded-md bg-[var(--gold)] px-4 py-2 text-sm font-semibold text-[var(--text-on-gold)]">
        Predau tura — sumar jurnalizat
      </button>

      <section aria-label="Predări anterioare">
        <p className="mb-2 text-sm font-semibold">Predări anterioare</p>
        {history.length === 0 ? (
          <p className="text-xs text-[var(--text-secondary)]">
            {historyRead ? "Nicio tură nu a fost predată încă." : "Se citește lista…"}
          </p>
        ) : null}
        {/* Who handed over, when, what was open at that moment and what
            they wrote: the entry said only the date and the note, so
            the next dispatcher could not tell whose shift it had been
            nor what it left behind. */}
        {history.map((h) => (
          <div key={h.id} className="mb-2 rounded border border-[var(--border)] p-2 text-xs">
            <p className="text-[var(--text-secondary)]">
              {new Date(h.created_at).toLocaleString("ro-RO", {
                dateStyle: "short",
                timeStyle: "short",
                timeZone: DISPATCH_TIME_ZONE,
              })}{" "}
              · predată de {names[h.dispatcher_id] ?? "un dispecer"}
            </p>
            <p>
              La predare: {handoverCount(h.active_mission_ids.length, "o misiune cu agent", "misiuni cu agent")} ·{" "}
              {handoverCount(h.unresolved_sos_ids.length, "o alertă SOS nerezolvată", "alerte SOS nerezolvate")} ·{" "}
              {handoverCount(
                h.pending_high_risk_mission_ids.length,
                "o misiune cu risc ridicat în așteptare",
                "misiuni cu risc ridicat în așteptare"
              )}
              .
            </p>
            <p className={h.note ? "mt-1" : "mt-1 text-[var(--text-secondary)]"}>{h.note ? h.note : "Fără notă."}</p>
          </div>
        ))}
      </section>
    </div>
  );
}

const REPORT_PERIODS = [7, 30, 90] as const;

function formatShare(value: number | null): string {
  return value === null ? "—" : `${Math.round(value * 100)}%`;
}

/**
 * Offers shown and offers paid (founder, 2026-12-04: the pilot prices
 * are a trial, and whether people pay them has to be measured). Reads
 * the booking_funnel view — counts and prices only — and adds the days
 * of the chosen period up per service, tariff and price.
 */
function ReportsTab() {
  const supabase = createClient();
  const [days, setDays] = useState<(typeof REPORT_PERIODS)[number]>(30);
  const [rows, setRows] = useState<FunnelRow[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    const from = new Date(Date.now() - (days - 1) * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    supabase
      .from("booking_funnel")
      .select("service_key, is_night, offer_total, offers, paid, in_review, not_paid")
      .gte("day", from)
      .then(({ data, error }) => {
        if (cancelled) return;
        setLoadError(error ? error.message : null);
        setRows(error ? [] : (data ?? []));
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [days]);

  const summary = summarizeFunnel(rows ?? []);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center gap-2">
        <span className="text-sm text-[var(--text-secondary)]">Perioada:</span>
        {REPORT_PERIODS.map((period) => (
          <button
            key={period}
            onClick={() => {
              setRows(null);
              setDays(period);
            }}
            className={`rounded-md border px-3 py-1 text-sm ${
              days === period
                ? "border-[var(--gold)] text-[var(--gold)]"
                : "border-[var(--border)] text-[var(--text-secondary)]"
            }`}
          >
            ultimele {period} {period < 20 ? "zile" : "de zile"}
          </button>
        ))}
      </div>

      {loadError ? <p className="text-sm text-[var(--danger)]">{loadError}</p> : null}

      {rows === null ? (
        <p className="text-sm text-[var(--text-secondary)]">Se încarcă…</p>
      ) : summary.lines.length === 0 ? (
        <p className="text-sm text-[var(--text-secondary)]">Nicio ofertă afișată în această perioadă.</p>
      ) : (
        <table className="w-full text-left text-sm">
          <thead className="text-xs text-[var(--text-secondary)]">
            <tr>
              <th className="py-2">Serviciu</th>
              <th className="py-2">Tarif</th>
              <th className="py-2 text-right">Preț ofertă</th>
              <th className="py-2 text-right">Oferte afișate</th>
              <th className="py-2 text-right">Plătite</th>
              <th className="py-2 text-right">În verificare</th>
              <th className="py-2 text-right">Neplătite</th>
              <th className="py-2 text-right">Plătite din cele hotărâte</th>
            </tr>
          </thead>
          <tbody>
            {summary.lines.map((line) => (
              <tr
                key={`${line.serviceKey}-${line.isNight ? "n" : "d"}-${line.offerTotal}`}
                className="border-t border-[var(--border)]"
              >
                <td className="py-2">{serviceLabel(line.serviceKey)}</td>
                <td className="py-2">{line.isNight ? "noapte" : "zi"}</td>
                <td className="py-2 text-right">{formatMoney(line.offerTotal)} lei</td>
                <td className="py-2 text-right">{line.offers}</td>
                <td className="py-2 text-right">{line.paid}</td>
                <td className="py-2 text-right">{line.inReview}</td>
                <td className="py-2 text-right">{line.notPaid}</td>
                <td className="py-2 text-right font-semibold">{formatShare(line.paidShare)}</td>
              </tr>
            ))}
            <tr className="border-t border-[var(--border)] font-semibold">
              <td className="py-2" colSpan={3}>
                Total
              </td>
              <td className="py-2 text-right">{summary.totals.offers}</td>
              <td className="py-2 text-right">{summary.totals.paid}</td>
              <td className="py-2 text-right">{summary.totals.inReview}</td>
              <td className="py-2 text-right">{summary.totals.notPaid}</td>
              <td className="py-2 text-right">{formatShare(summary.totals.paidShare)}</td>
            </tr>
          </tbody>
        </table>
      )}

      <p className="text-xs text-[var(--text-secondary)]">
        O ofertă afișată = o rezervare ajunsă până la preț. „Plătită” = suma a fost blocată pe card. „În verificare” = misiune
        cu risc ridicat care așteaptă decizia dispecerului. „Neplătită” = clientul a văzut prețul și nu a plătit. Procentul se
        calculează doar din ofertele hotărâte (plătite + neplătite). Zilele sunt pe ora României. În mediul de test, tabelul
        cuprinde și rezervările de probă.
      </p>
    </div>
  );
}

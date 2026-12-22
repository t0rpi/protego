"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  bookedTimeStatus,
  computeMapBounds,
  decodePolyline,
  formatMoney,
  isCertificateRefusal,
  isChildRelation,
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

type Tab = "map" | "sos" | "risk" | "agents" | "messages" | "handover" | "reports";

const TAB_LABEL: Record<Tab, string> = {
  map: "Hartă & cozi",
  sos: "Consolă SOS",
  risk: "Risc ridicat",
  agents: "Agenți",
  messages: "Mesaje clienți",
  handover: "Predare tură",
  reports: "Rapoarte",
};

// P3 QA fix (founder): "it's confusing — notifications arrive but it's
// unclear what to DO... any new dispatcher understands the job without
// training." A one-line subtitle under the tab nav, naming the actual
// task on that tab, not just its title.
const TAB_SUBTITLE: Record<Tab, string> = {
  map: "Atribuie manual misiunile neasignate unui agent disponibil — alege agentul, trimite oferta.",
  sos: "Preia alerta, sună imediat, bifează pașii protocolului, apoi închide cu jurnal completat.",
  risk: "Sună clientul, verifică identitatea (nivel 2), apoi decide individual — confirmă sau refuză.",
  agents:
    "Un agent primește oferte doar după ce i-ai verificat atestatul profesional după original. Seria și numărul înregistrate aici sunt arătate clientului la care merge agentul.",
  messages:
    "Ce scriu clienții despre o misiune încheiată sau anulată. Citește, sună clientul dacă e nevoie, apoi marchează mesajul ca preluat.",
  handover: "Lasă un sumar scris pentru dispecerul care preia tura după tine.",
  reports: "Câți oameni văd o ofertă și câți o plătesc, pe servicii și pe prețuri.",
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
}) {
  const height = props.height ?? 260;
  return (
    <RealMap
      markers={props.markers}
      encodedPolyline={props.encodedPolyline}
      height={height}
      emptyNote={props.emptyMessage ?? EMPTY_MAP_MESSAGE}
      fallback={<DispatcherMapSchematic {...props} height={height} />}
    />
  );
}

const MAP_MARKER_COLOR: Record<MapMarker["kind"], string> = {
  origin: "var(--gold)",
  destination: "var(--gold)",
  agent: "var(--gold)",
  mission: "var(--gold)",
  sos: "var(--danger)",
};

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
}: {
  markers: MapMarker[];
  encodedPolyline?: string | null;
  height?: number;
  emptyMessage?: string;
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
              style={{ left: `${unit.x * 100}%`, top: `${unit.y * 100}%` }}
              title={marker.label ?? marker.kind}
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

export function ConsoleClient() {
  const [tab, setTab] = useState<Tab>("map");
  const [now, setNow] = useState(() => new Date());
  const [dispatcherName, setDispatcherName] = useState<string | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const [unreadAlerts, setUnreadAlerts] = useState(0);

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
    if (unreadAlerts === 0) {
      document.title = DEFAULT_TITLE;
      return;
    }
    let flipped = false;
    const interval = setInterval(() => {
      document.title = flipped
        ? DEFAULT_TITLE
        : `🔴 ${unreadAlerts} ${unreadAlerts === 1 ? "alertă nouă" : "alerte noi"}`;
      flipped = !flipped;
    }, 1000);
    return () => {
      clearInterval(interval);
      document.title = DEFAULT_TITLE;
    };
  }, [unreadAlerts]);

  const notify = useCallback((urgent: boolean) => {
    setUnreadAlerts((n) => n + 1);
    const ctx = audioCtxRef.current;
    if (ctx && ctx.state === "running") {
      beepOn(ctx, urgent);
    }
    // If sound isn't unlocked yet, it's silently skipped here — the
    // title blink + badge above are the guaranteed-to-work fallback.
  }, []);

  function selectTab(key: Tab) {
    setTab(key);
    // Switching to the tab that actually shows the new arrival is a
    // clear enough "I've seen it" signal to clear the badge/title.
    if (key === "map" || key === "sos") setUnreadAlerts(0);
  }

  useEffect(() => {
    const supabase = createClient();
    supabase.auth.getUser().then(async ({ data }) => {
      if (!data.user) return;
      const { data: profile } = await supabase.from("profiles").select("full_name").eq("id", data.user.id).single();
      setDispatcherName(profile?.full_name ?? data.user.email ?? null);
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

  return (
    <main className="min-h-screen p-6 text-[var(--text-primary)]">
      <div className="mb-3 flex items-center justify-between text-sm text-[var(--text-secondary)]">
        <div className="flex items-center gap-4">
          <BrandMark size="sm" />
          <span>{dispatcherName ? `Dispecer: ${dispatcherName}` : null}</span>
        </div>
        <div className="flex items-center gap-3">
          {unreadAlerts > 0 ? (
            <button
              onClick={() => setUnreadAlerts(0)}
              className="animate-pulse rounded-full bg-[var(--danger)] px-3 py-1 text-xs font-semibold text-white"
              title="Alertă nouă — click pentru a marca drept văzută"
            >
              🔴 {unreadAlerts} {unreadAlerts === 1 ? "alertă nouă" : "alerte noi"}
            </button>
          ) : null}
          {waitingMessages > 0 ? (
            <button
              onClick={() => selectTab("messages")}
              className="rounded-full border border-[var(--gold)] px-3 py-1 text-xs font-semibold text-[var(--gold)]"
            >
              {waitingMessages === 1 ? "1 mesaj de la un client" : `${waitingMessages} mesaje de la clienți`}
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
            {now.toLocaleTimeString("ro-RO", { hour: "2-digit", minute: "2-digit", second: "2-digit" })}
          </span>
        </div>
      </div>
      <nav className="mb-6 flex gap-2 border-b border-[var(--border)] pb-3">
        {(Object.keys(TAB_LABEL) as Tab[]).map((key) => (
          <button
            key={key}
            onClick={() => selectTab(key)}
            className={`rounded-md px-3 py-2 text-sm font-semibold ${
              tab === key ? "bg-[var(--gold)] text-[var(--text-on-gold)]" : "text-[var(--text-secondary)]"
            }`}
          >
            {TAB_LABEL[key]}
          </button>
        ))}
      </nav>

      <p className="mb-6 text-sm text-[var(--text-secondary)]">{TAB_SUBTITLE[tab]}</p>

      {tab === "map" ? <MapQueueTab notify={notify} /> : null}
      {tab === "sos" ? <SosTab notify={notify} /> : null}
      {tab === "risk" ? <HighRiskTab /> : null}
      {tab === "agents" ? <AgentsTab /> : null}
      {tab === "messages" ? <FeedbackTab onChanged={checkWaitingMessages} /> : null}
      {tab === "handover" ? <HandoverTab /> : null}
      {tab === "reports" ? <ReportsTab /> : null}
    </main>
  );
}

// ---------------------------------------------------------------------------
// Map & queue

interface ActiveMissionRow {
  id: string;
  status: string;
  city: string;
  agent_name: string | null;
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

interface QueueRow {
  id: string;
  service_key: string;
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
}

const NO_CERTIFICATE_MESSAGE =
  "Agentul ales nu are atestatul profesional verificat, deci nu poate primi oferte. Verifică-l după original în fila „Agenți”.";

/** What the client bought on top of the mission, for the dispatcher's detail panel. */
function paidAddons(detail: {
  wait_at_destination_minutes: number | null;
  accompany_inside_minutes: number | null;
  route_stop_requested: boolean;
  round_trip_requested: boolean;
}): string[] {
  const lines: string[] = [];
  if (detail.round_trip_requested) lines.push("dus-întors (întoarcere la adresa de preluare)");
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
  protected_person_name: string | null;
  protected_person_relation: string | null;
  distance_km: number | null;
  scheduled_at: string | null;
  agent_preference: string | null;
  dress_code: string | null;
  mobility: string | null;
  service_key: string | null;
  /** Null while the client has not answered the question; such a mission
   * cannot be quoted, so it never reaches the queue. */
  context_threat_known: boolean | null;
  context_kind: string | null;
  context_details: string | null;
  client_name: string | null;
  verification_level: number | null;
  quote_total: number | null;
  status: string;
}

function MapQueueTab({ notify }: { notify: (urgent: boolean) => void }) {
  const supabase = createClient();
  const [active, setActive] = useState<ActiveMissionRow[]>([]);
  const [queue, setQueue] = useState<QueueRow[]>([]);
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
  // Closing a mission, or ending it in the agent's place: both need a
  // written reason, kept in the audit log.
  const [closeReason, setCloseReason] = useState("");
  const [closeCause, setCloseCause] = useState<CloseCause | null>(null);
  // Kept with the mission it was worked out for; the cause is in the
  // answer itself. Shown only while both still match what is on screen.
  const [closePreview, setClosePreview] = useState<(ClosePreview & { missionId: string }) | null>(null);
  const [closeBusy, setCloseBusy] = useState(false);
  const [closeMessage, setCloseMessage] = useState<string | null>(null);
  const knownQueueIds = useRef<Set<string> | null>(null);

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

  async function openDetail(missionId: string) {
    setDetailId(missionId);
    setDetail(null);
    setCloseReason("");
    setCloseCause(null);
    setClosePreview(null);
    setCloseMessage(null);
    const { data: m } = await supabase
      .from("missions")
      .select(
        "status, pickup_address, pickup_lat, pickup_lng, destination_address, pickup_details, destination_details, party_size, agent_count, wait_at_destination_minutes, accompany_inside_minutes, route_stop_requested, round_trip_requested, protected_person_id, distance_km, scheduled_at, agent_preference, dress_code, mobility, context_threat_known, context_kind, context_details, client_id, services(key)"
      )
      .eq("id", missionId)
      .single();
    if (!m) return;
    const [{ data: profile }, { data: quote }, { data: person }] = await Promise.all([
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
    ]);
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
      protected_person_name: person?.full_name ?? null,
      protected_person_relation: person?.relation ?? null,
      distance_km: m.distance_km,
      scheduled_at: m.scheduled_at,
      agent_preference: m.agent_preference,
      dress_code: m.dress_code,
      mobility: m.mobility,
      service_key: (m as unknown as { services: { key: string } | null }).services?.key ?? null,
      context_threat_known: m.context_threat_known,
      context_kind: m.context_kind,
      context_details: m.context_details,
      client_name: profile?.full_name ?? null,
      verification_level: profile?.verification_level ?? null,
      quote_total: quote?.total_estimate ?? null,
      status: m.status,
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
    const { data: activeMissions } = await supabase
      .from("missions")
      .select("id, status, city, started_at, duration_hours, services(key)")
      .in("status", ["assigned", "enroute", "arrived", "active"]);

    const rows: ActiveMissionRow[] = [];
    for (const m of activeMissions ?? []) {
      const { data: offer } = await supabase
        .from("mission_offers")
        .select("agent_id")
        .eq("mission_id", m.id)
        .eq("status", "accepted")
        .maybeSingle();
      // The name is read through the agent's own row. An offer has no
      // direct link to a profile, so asking for the name on the offer
      // itself returned nothing and the column showed "—" for every
      // mission (seen in the live test of 2026-12-05).
      const { data: agentRow } = offer
        ? await supabase.from("agents").select("id, profiles(full_name)").eq("id", offer.agent_id).maybeSingle()
        : { data: null };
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
        agent_name: offer
          ? agentDisplayName(
              (agentRow as unknown as { profiles: { full_name: string | null } | null } | null)?.profiles?.full_name ??
                null,
              offer.agent_id
            )
          : null,
        position: loc && loc.lat !== null && loc.lng !== null ? { lat: loc.lat, lng: loc.lng } : null,
        minutes_over: time?.minutesOver ?? null,
        ends_at: time ? time.endsAt.toLocaleTimeString("ro-RO", { hour: "2-digit", minute: "2-digit" }) : null,
        minutes_left: time ? time.minutesLeft : null,
      });
    }
    setActive(rows);

    const { data: missions } = await supabase
      .from("missions")
      .select("id, city, elevated_priority, created_at, agent_count, services(key)")
      .eq("status", "confirmed")
      .order("elevated_priority", { ascending: false })
      .order("created_at", { ascending: true });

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
      city: row.city,
      elevated_priority: row.elevated_priority,
      created_at: row.created_at,
      pending_offers: pendingCount.get(row.id) ?? 0,
      agent_count: row.agent_count ?? 1,
      accepted_agent_ids: acceptedBy.get(row.id) ?? [],
      // An answer that failed to arrive is not treated as "no money held".
      has_valid_hold: holdChecks[index]?.data !== false,
    }));
    // Dispatcher-5: alert on a genuinely NEW queue arrival, never on the
    // first load of this tab (knownQueueIds starts null specifically so
    // that first load can be distinguished from "queue really is empty").
    if (knownQueueIds.current !== null) {
      const isNew = newQueue.some((row) => !knownQueueIds.current!.has(row.id));
      if (isNew) notify(false);
    }
    knownQueueIds.current = new Set(newQueue.map((row) => row.id));
    setQueue(newQueue);

    const { data: settings } = await supabase.from("dispatch_settings").select("city, offer_seconds");
    setOfferSeconds(Object.fromEntries((settings ?? []).map((row) => [row.city, row.offer_seconds])));

    // Dispatcher-4: show the full active roster (not just currently-free
    // agents) with a visible availability status, so the dispatcher can
    // see who's on shift but busy — rather than agents silently vanishing
    // from the list the moment they're on a mission.
    const { data: agentRows } = await supabase
      .from("agents")
      .select("id, rating, badges, is_available, certificate_verified_at, profiles(full_name)")
      .eq("status", "active");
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
        };
      })
    );
  }

  useEffect(() => {
    load();
    // Dispatcher-2/5: the console had no periodic refresh at all before —
    // "waiting since" timestamps need fresh data to stay meaningful, and
    // the audible-alert diff above only has something to compare against
    // if the queue actually gets re-fetched.
    const interval = setInterval(load, 8000);
    return () => clearInterval(interval);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const ranked = rankAgentSuggestions(agents);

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
        "Niciun agent nu poate primi acum oferta: sunt indisponibili, pe altă misiune, fără atestat verificat sau o au deja. Alege un agent din listă sau așteaptă."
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
      <section>
        <h2 className="mb-2 text-lg font-semibold">Hartă — agenți și misiuni active</h2>
        <DispatcherMap
          height={260}
          markers={active
            .filter((m): m is ActiveMissionRow & { position: { lat: number; lng: number } } => m.position !== null)
            .map((m) => ({
              id: m.id,
              kind: "agent",
              lat: m.position.lat,
              lng: m.position.lng,
              label: `${m.agent_name ?? "agent"} · ${missionStatusLabel(m.status)}`,
            }))}
        />
      </section>

      <section>
        <h2 className="mb-2 text-lg font-semibold">Misiuni active · {active.length}</h2>
        <table className="w-full border-collapse text-sm">
          <thead>
            <tr className="border-b border-[var(--border)] text-left">
              <th className="py-2">Status</th>
              <th className="py-2">Oraș</th>
              <th className="py-2">Agent</th>
              <th className="py-2">Timp rezervat</th>
            </tr>
          </thead>
          <tbody>
            {active.map((m) => (
              <tr
                key={m.id}
                className="cursor-pointer border-b border-[var(--border)] hover:bg-[var(--surface-card)]"
                onClick={() => openDetail(m.id)}
              >
                <td className="py-2">{missionStatusLabel(m.status)}</td>
                <td className="py-2">{m.city}</td>
                <td className="py-2">{m.agent_name ?? "—"}</td>
                <td className="py-2">
                  {m.minutes_over !== null ? (
                    <span className="rounded-full bg-[var(--danger)] px-3 py-1 text-xs font-semibold text-white">
                      depășit cu {m.minutes_over} min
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
          Atinge un rând pentru detalii. De acolo poți închide o misiune care nu mai poate continua sau o poți încheia
          în locul agentului.
        </p>
      </section>

      <section>
        <h2 className="mb-2 text-lg font-semibold">Coada de asignare · {queue.length} neasignate</h2>
        {message ? <p className="mb-2 text-sm text-[var(--gold)]">{message}</p> : null}
        <table className="w-full border-collapse text-sm">
          <thead>
            <tr className="border-b border-[var(--border)] text-left">
              <th className="py-2">Serviciu</th>
              <th className="py-2">Oraș</th>
              <th className="py-2">Așteaptă de la</th>
              <th className="py-2">Prioritate</th>
              <th className="py-2">Sugestii ordonate — distanță · rating · badge · vehicul</th>
              <th className="py-2">Acțiune</th>
            </tr>
          </thead>
          <tbody>
            {queue.map((row) => (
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
                  <select
                    className="rounded border border-[var(--border)] bg-[var(--surface-card)] px-2 py-1"
                    value={selectedAgent[row.id] ?? ""}
                    onChange={(e) => setSelectedAgent((prev) => ({ ...prev, [row.id]: e.target.value }))}
                  >
                    <option value="">— alege agent —</option>
                    {ranked.map((a) => (
                      <option
                        key={a.agentId}
                        value={a.agentId}
                        disabled={
                          !a.is_available || !a.has_verified_certificate || row.accepted_agent_ids.includes(a.agentId)
                        }
                      >
                        {agentDisplayName(a.full_name, a.agentId)} · ★{a.rating ?? "—"} · {a.badgeCount} badge-uri
                        {a.hasVehicle ? " · vehicul" : ""} ·{" "}
                        {row.accepted_agent_ids.includes(a.agentId)
                          ? "a acceptat, e în echipă"
                          : !a.has_verified_certificate
                          ? "fără atestat verificat"
                          : a.is_available
                            ? "disponibil"
                            : "ocupat"}
                      </option>
                    ))}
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
          Distanța nu este încă disponibilă (nicio poziție agent înainte de asignare) — sugestiile se bazează pe
          rating, badge-uri și vehicul. Atinge un rând pentru detalii complete ale misiunii.
        </p>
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
                <p>
                  <span className="text-[var(--text-secondary)]">Client:</span>{" "}
                  {detail.client_name ?? "—"} · nivel verificare {detail.verification_level ?? "?"}
                </p>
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
                  {detail.scheduled_at ? new Date(detail.scheduled_at).toLocaleString("ro-RO") : "acum"}
                </p>
                <p>
                  <span className="text-[var(--text-secondary)]">Mobilitate:</span> {mobilityLabel(detail.mobility)}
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

function SosTab({ notify }: { notify: (urgent: boolean) => void }) {
  const supabase = createClient();
  const [events, setEvents] = useState<SosEventRow[]>([]);
  const [resolvedToday, setResolvedToday] = useState(0);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [journalDraft, setJournalDraft] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [now, setNow] = useState(() => new Date());
  const knownEventIds = useRef<Set<string> | null>(null);
  const [context, setContext] = useState<SosContext | null>(null);

  useEffect(() => {
    const interval = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(interval);
  }, []);

  async function load() {
    const { data } = await supabase
      .from("shield_events")
      .select("id, source, event_type, status, triggered_by, mission_id, lat, lng, protocol_steps, journal, created_at")
      .in("status", ["open", "acknowledged"])
      .order("created_at", { ascending: false });
    const rows = (data ?? []) as unknown as SosEventRow[];
    // Dispatcher-5: SOS is the one place a dispatcher must never miss a
    // new arrival — same first-load guard as the queue tab, plus a
    // louder/urgent tone.
    if (knownEventIds.current !== null) {
      const isNew = rows.some((row) => !knownEventIds.current!.has(row.id));
      if (isNew) notify(true);
    }
    knownEventIds.current = new Set(rows.map((row) => row.id));
    setEvents(rows);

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

  const selected = events.find((e) => e.id === selectedId) ?? null;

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
    setJournalDraft("");
    await load();
  }

  const allStepsChecked = selected ? SOS_PROTOCOL_STEPS.every((s) => selected.protocol_steps[s]) : false;

  return (
    <div className="grid grid-cols-1 gap-6 md:grid-cols-3">
      <section className="md:col-span-1">
        <p className="mb-3 text-sm text-[var(--text-secondary)]">
          Alerte active · {events.length} · Rezolvate azi · {resolvedToday}
        </p>
        <p className="mb-3 text-xs text-[var(--text-secondary)]">
          KPI: prim contact sub 60 de secunde. Tratament identic pentru utilizatorii Shield gratuiți și clienții
          plătitori.
        </p>
        <ul className="flex flex-col gap-2">
          {events.map((event) => (
            <li key={event.id}>
              <button
                onClick={() => setSelectedId(event.id)}
                className={`w-full rounded-md border px-3 py-2 text-left text-sm ${
                  selectedId === event.id ? "border-[var(--gold)]" : "border-[var(--border)]"
                }`}
              >
                <span className="font-semibold text-[var(--danger)]">{event.event_type}</span> · {event.status}
                {event.mission_id ? ` · Misiune #${event.mission_id.slice(0, 8)}` : " · Shield · utilizator gratuit"}
                <br />
                <span className="text-xs text-[var(--text-secondary)]">de {formatElapsed(event.created_at, now)}</span>
              </button>
            </li>
          ))}
        </ul>
      </section>

      <section className="md:col-span-2">
        {!selected ? (
          <p className="text-sm text-[var(--text-secondary)]">Selectează o alertă din listă.</p>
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
              onChange={(e) => setJournalDraft(e.target.value)}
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
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [message, setMessage] = useState<string | null>(null);

  async function load() {
    const { data: missions } = await supabase.from("missions").select("id, city, client_id").eq("status", "review");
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

      {rows.length === 0 ? <p className="text-sm text-[var(--text-secondary)]">Nicio misiune în verificare.</p> : null}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Shift handover

function HandoverTab() {
  const supabase = createClient();
  const [note, setNote] = useState("");
  const [preview, setPreview] = useState({ active: 0, sos: 0, risk: 0 });
  const [message, setMessage] = useState<string | null>(null);
  const [history, setHistory] = useState<{ id: string; created_at: string; note: string | null }[]>([]);

  async function load() {
    const [{ count: active }, { count: sos }, { count: risk }, { data: past }] = await Promise.all([
      supabase.from("missions").select("id", { count: "exact", head: true }).in("status", ["assigned", "enroute", "arrived", "active"]),
      supabase.from("shield_events").select("id", { count: "exact", head: true }).in("status", ["open", "acknowledged"]),
      supabase.from("missions").select("id", { count: "exact", head: true }).eq("status", "review"),
      supabase.from("shift_handovers").select("id, created_at, note").order("created_at", { ascending: false }).limit(10),
    ]);
    setPreview({ active: active ?? 0, sos: sos ?? 0, risk: risk ?? 0 });
    setHistory(past ?? []);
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

      <div>
        <p className="mb-2 text-sm font-semibold">Predări anterioare</p>
        {history.map((h) => (
          <div key={h.id} className="mb-2 rounded border border-[var(--border)] p-2 text-xs">
            <p className="text-[var(--text-secondary)]">{new Date(h.created_at).toLocaleString("ro-RO")}</p>
            {h.note ? <p>{h.note}</p> : null}
          </div>
        ))}
      </div>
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

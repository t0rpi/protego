import { useCallback, useEffect, useRef, useState } from "react";
import { ActivityIndicator, Linking, Pressable, ScrollView, Text, TextInput, View } from "react-native";
import { useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import { useTranslation } from "react-i18next";
import {
  agentNavigationLeg,
  bookedTimeStatus,
  extensionStepAmount,
  isCertificateRefusal,
  navigationLinks,
  timeAmount,
  TRACKING_PERSIST_INTERVAL_SECONDS,
  VEHICLE_CHECKLIST_PHOTO_KEYS,
  type TimeAmount,
  type VehiclePhotoKey,
  agentTeamRole,
  isNotTeamLeadRefusal,
  isTeamMission,
} from "@protego/domain";
import { Banner, HoldPressable, Map } from "@protego/ui";
import { MissionTeamCard, useMissionTeam } from "../../../../lib/mission-team";
import { describeAddons } from "../../../../lib/addons";
import { formatTime } from "../../../../lib/format";
import { supabase } from "../../../../lib/supabase";
import { mapLabels } from "../../../../lib/maps";
import { useAuth } from "../../../../lib/auth-context";
import { captureMissionPayment } from "../../../../lib/payments";
import { getCurrentDevicePosition, type DevicePositionResult } from "../../../../lib/gps-location";
import { useMissionRoute } from "../../../../lib/use-mission-route";
import { bookingStyles as s } from "../../../../lib/booking-styles";
import {
  AGENT_MISSION_STATUS_KEY,
  AGENT_MOBILITY_KEY,
  CONTEXT_KIND_KEY,
  PERSON_RELATION_KEY,
  SERVICE_TITLE_KEY,
} from "../../../../lib/enum-labels";

interface Brief {
  mission_status: string;
  mobility: string;
  pickup_address: string | null;
  /** The exact pickup point the client confirmed on the map; null without it. */
  pickup_lat: number | null;
  pickup_lng: number | null;
  destination_address: string | null;
  pickup_details: string | null;
  destination_details: string | null;
  verification_code: string | null;
  context_kind: string;
  context_details: string | null;
  client_full_name: string | null;
  party_size: number | null;
  wait_at_destination_minutes: number | null;
  accompany_inside_minutes: number | null;
  route_stop_requested: boolean | null;
  /** Round trip: the way back was booked; when the agent set off back, if they have. */
  round_trip_requested: boolean | null;
  return_started_at: string | null;
  protected_person_name: string | null;
  protected_person_relation: string | null;
  service_key: string;
  duration_hours: number | null;
  started_at: string | null;
  /** The time the client has added by extensions paid for, in hours. */
  paid_extension_hours: number;
  /** The team: how many agents the client asked for, how many have accepted, whether this agent leads. */
  agent_count: number;
  team_accepted: number;
  is_team_lead: boolean;
}

/** The services sold by time: the ones with a booked end and extensions. */
const TIME_SERVICES = new Set(["escort", "hourly"]);
/** How often the brief is re-read while protection is active, so an extension the client buys shows up. */
const ACTIVE_REFRESH_MS = 15000;

interface Checklist {
  consent_signed_at: string | null;
  insurance_confirmed: boolean;
  photos: Partial<Record<VehiclePhotoKey, string>>;
}

interface ChatMessage {
  id: string;
  sender_id: string;
  body: string;
  created_at: string;
}

/** Which wording the navigation line gets, by the part of the mission the agent is travelling on. */
const NAVIGATION_LABEL_KEY = {
  pickup: "agentApp.navToClient",
  destination: "agentApp.navToDestination",
  return: "agentApp.navBack",
} as const;

const PHOTO_LABEL_KEY: Record<VehiclePhotoKey, string> = {
  front: "agentApp.photoFront",
  back: "agentApp.photoBack",
  left: "agentApp.photoLeft",
  right: "agentApp.photoRight",
  km: "agentApp.photoKm",
  fuel: "agentApp.photoFuel",
};

/**
 * Mission brief + one-tap status flow + client-vehicle checklist +
 * completion — one adaptive screen, same pattern as the client booking
 * wizard (single screen, content keyed by state) rather than a separate
 * route per status. Photo capture is a mock: tapping an empty slot
 * records a placeholder storage path, the same shape a real upload
 * would produce — no camera/image-picker library is wired in this
 * milestone (disclosed simplification, same category as M2's payment stub).
 */
export default function MissionScreen() {
  const { t, i18n } = useTranslation();
  const router = useRouter();
  const { missionId } = useLocalSearchParams<{ missionId: string }>();
  const { session } = useAuth();

  const [brief, setBrief] = useState<Brief | null>(null);
  const [checklist, setChecklist] = useState<Checklist | null>(null);
  const [enteredCode, setEnteredCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reviewing, setReviewing] = useState(false);
  const [summary, setSummary] = useState("");
  const [incidentCount, setIncidentCount] = useState(0);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [messageBody, setMessageBody] = useState("");
  // null until the first reading of this mission has come back.
  const [locationState, setLocationState] = useState<DevicePositionResult["status"] | null>(null);
  // The agent's own last reading, for their own map. It is the same
  // reading that is sent to the client; nothing is read just for the map.
  const [ownPosition, setOwnPosition] = useState<{ lat: number; lng: number } | null>(null);
  const [sosEventId, setSosEventId] = useState<string | null>(null);
  const [sosHoldProgress, setSosHoldProgress] = useState(0);
  // The clock as of the last load, for the time left of what the client booked.
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [confirmLeave, setConfirmLeave] = useState(false);
  const sosHoldInterval = useRef<ReturnType<typeof setInterval> | null>(null);
  const paidExtensionHours = useRef(0);

  const load = useCallback(async () => {
    if (!missionId) return;
    const { data } = await supabase
      .from("agent_mission_briefs")
      .select(
        "mission_status, mobility, pickup_address, pickup_lat, pickup_lng, destination_address, pickup_details, destination_details, verification_code, context_kind, context_details, client_full_name, party_size, protected_person_name, protected_person_relation, wait_at_destination_minutes, accompany_inside_minutes, route_stop_requested, round_trip_requested, return_started_at, service_key, duration_hours, started_at, paid_extensions, agent_count, team_accepted, is_team_lead"
      )
      .eq("mission_id", missionId)
      .eq("offer_status", "accepted")
      .maybeSingle();
    // How much time the extensions have added is asked of the server:
    // one extension is not the same size at every point of a mission
    // (P14), so their number is not enough. An answer that does not
    // come leaves the time known so far.
    if (data?.mission_status === "active" && (data.paid_extensions ?? 0) > 0) {
      const { data: extensionHours } = await supabase.rpc("mission_paid_extension_hours", {
        p_mission_id: missionId,
      });
      const hours = Number(extensionHours);
      if (extensionHours !== null && Number.isFinite(hours) && hours >= 0) paidExtensionHours.current = hours;
    } else if (data) {
      paidExtensionHours.current = 0;
    }
    setNowMs(Date.now());
    setBrief(
      data
        ? {
            mission_status: data.mission_status ?? "",
            mobility: data.mobility ?? "",
            pickup_address: data.pickup_address,
            pickup_lat: data.pickup_lat ?? null,
            pickup_lng: data.pickup_lng ?? null,
            destination_address: data.destination_address,
            pickup_details: data.pickup_details,
            destination_details: data.destination_details,
            verification_code: data.verification_code,
            context_kind: data.context_kind ?? "",
            context_details: data.context_details,
            client_full_name: data.client_full_name,
            party_size: data.party_size,
            wait_at_destination_minutes: data.wait_at_destination_minutes,
            accompany_inside_minutes: data.accompany_inside_minutes,
            route_stop_requested: data.route_stop_requested,
            round_trip_requested: data.round_trip_requested,
            return_started_at: data.return_started_at,
            protected_person_name: data.protected_person_name,
            protected_person_relation: data.protected_person_relation,
            service_key: data.service_key ?? "",
            duration_hours: data.duration_hours,
            started_at: data.started_at,
            paid_extension_hours: paidExtensionHours.current,
            agent_count: data.agent_count ?? 1,
            team_accepted: data.team_accepted ?? 0,
            is_team_lead: data.is_team_lead ?? false,
          }
        : null
    );

    if (data?.mobility === "client_vehicle") {
      const { data: c } = await supabase
        .from("mission_vehicle_checklists")
        .select("consent_signed_at, insurance_confirmed, photos")
        .eq("mission_id", missionId)
        .maybeSingle();
      setChecklist(c ? { ...c, photos: (c.photos as Partial<Record<VehiclePhotoKey, string>>) ?? {} } : null);
    }

    const { count } = await supabase
      .from("incident_reports")
      .select("id", { count: "exact", head: true })
      .eq("mission_id", missionId);
    setIncidentCount(count ?? 0);

    const { data: chat } = await supabase
      .from("mission_chat_messages")
      .select("id, sender_id, body, created_at")
      .eq("mission_id", missionId)
      .order("created_at", { ascending: true });
    setMessages(chat ?? []);

    if (session) {
      const { data: openSos } = await supabase
        .from("shield_events")
        .select("id")
        .eq("mission_id", missionId)
        .eq("triggered_by", session.user.id)
        .in("status", ["open", "acknowledged"])
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      setSosEventId(openSos?.id ?? null);
    }
  }, [missionId, session]);

  useEffect(() => {
    // Simple fetch-on-mount/dependency-change pattern; no data-fetching
    // library wired yet — same accepted exception as the M2 admin
    // pricing page (see that file's comment).
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load])
  );

  // While the mission is running, the brief is re-read every few
  // seconds: that is how the agent learns that the client has extended,
  // how the time left stays current, and how the agent finds out that a
  // dispatcher has closed the mission.
  const liveNow = ["assigned", "enroute", "arrived", "active"].includes(brief?.mission_status ?? "");
  // A team (registry B8): the mission waits ("confirmed") until every
  // agent asked for has accepted, and the first to accept leads it.
  const teamMission = isTeamMission(brief?.agent_count);
  const teamRole = brief
    ? agentTeamRole({ missionStatus: brief.mission_status, agentCount: brief.agent_count, isLead: brief.is_team_lead })
    : "lead";
  const leads = teamRole === "lead";
  const team = useMissionTeam(missionId, teamMission, nowMs);

  // Where the client is and where they are going, as points for the
  // agent's map; asked for once per pair of addresses. The brief only
  // carries the addresses once the offer is accepted, so nothing is
  // looked up for a mission that is not this agent's.
  const routeInfo = useMissionRoute(
    liveNow ? brief?.pickup_address : null,
    liveNow ? brief?.destination_address : null,
    // The pin the client confirmed: the map and "Navighează" lead to
    // it, not to wherever the address alone would be looked up.
    liveNow && brief && brief.pickup_lat !== null && brief.pickup_lng !== null
      ? { lat: brief.pickup_lat, lng: brief.pickup_lng }
      : null
  );
  useFocusEffect(
    useCallback(() => {
      if (!liveNow) return;
      const interval = setInterval(() => {
        void load();
      }, ACTIVE_REFRESH_MS);
      return () => clearInterval(interval);
    }, [load, liveNow])
  );

  async function advanceStatus(next: "enroute" | "arrived") {
    if (!missionId) return;
    setBusy(true);
    setError(null);
    const { error: updateError } = await supabase.from("missions").update({ status: next }).eq("id", missionId);
    setBusy(false);
    if (updateError) {
      setError(isNotTeamLeadRefusal(updateError) ? t("agentApp.notTeamLead") : updateError.message);
      return;
    }
    load();
  }

  /** An agent who has accepted and waits for the rest of the team steps out; the place goes to someone else. */
  async function leaveTeam() {
    if (!missionId) return;
    setBusy(true);
    setError(null);
    const { error: leaveError } = await supabase.rpc("agent_cancel_mission", { p_mission_id: missionId });
    setBusy(false);
    if (leaveError) {
      setError(leaveError.message);
      return;
    }
    router.replace("/agent");
  }

  // The agent's own position, read from the device while the mission is
  // under way and sent through record_mission_location(), the path the
  // client's map and the dispatcher's console read. Until 2026-12-06
  // this was a made-up walk around a fixed point in Oradea, shown to the
  // client as if it were the agent: simulated data with nothing on
  // screen saying so. Now it is the real position or nothing, and when
  // it is nothing the agent is told (see the banner below).
  // In a team only the lead's position is sent for now: the client's and
  // the dispatcher's maps show one mark per mission, and two phones
  // would make it jump between two places. A mark for every agent comes
  // with the second part of the team work.
  const tracking = Boolean(brief && leads && ["enroute", "arrived", "active"].includes(brief.mission_status));
  useEffect(() => {
    if (!missionId || !tracking) return;
    let cancelled = false;
    async function report() {
      const position = await getCurrentDevicePosition({ fresh: true });
      if (cancelled) return;
      setLocationState(position.status);
      if (position.status !== "ok") return;
      setOwnPosition({ lat: position.lat, lng: position.lng });
      await supabase.rpc("record_mission_location", {
        p_mission_id: missionId as string,
        p_lat: position.lat,
        p_lng: position.lng,
      });
    }
    void report();
    const interval = setInterval(() => void report(), TRACKING_PERSIST_INTERVAL_SECONDS * 1000);
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, [missionId, tracking]);

  async function sendMessage() {
    if (!missionId || !session || !messageBody.trim()) return;
    const { error: sendError } = await supabase
      .from("mission_chat_messages")
      .insert({ mission_id: missionId, sender_id: session.user.id, body: messageBody });
    if (!sendError) {
      setMessageBody("");
      load();
    }
  }

  async function triggerEmergency() {
    if (!missionId) return;
    const { data, error: sosError } = await supabase.rpc("trigger_sos", { p_mission_id: missionId });
    if (!sosError) setSosEventId(data);
  }

  async function cancelEmergency() {
    if (!sosEventId) return;
    await supabase.rpc("cancel_sos", { p_event_id: sosEventId });
    setSosEventId(null);
  }

  async function togglePhoto(key: VehiclePhotoKey) {
    if (!missionId || !checklist) return;
    const nextPhotos = { ...checklist.photos };
    if (nextPhotos[key]) {
      delete nextPhotos[key];
    } else {
      // Mock capture (no camera/image-picker wired this milestone — see
      // this file's header comment); Date.now() here is an event-handler
      // side effect, not a render-time computation, but the lint rule
      // can't tell the two apart statically.
      // eslint-disable-next-line react-hooks/purity
      nextPhotos[key] = `vehicle-checklists/${missionId}/${key}-${Date.now()}.jpg`;
    }
    const { error: photoError } = await supabase
      .from("mission_vehicle_checklists")
      .update({ photos: nextPhotos })
      .eq("mission_id", missionId);
    if (!photoError) {
      setChecklist({ ...checklist, photos: nextPhotos });
    }
  }

  const checklistComplete = checklist
    ? VEHICLE_CHECKLIST_PHOTO_KEYS.every((key) => Boolean(checklist.photos[key]))
    : true;

  async function startProtection() {
    if (!missionId) return;
    setBusy(true);
    setError(null);
    const { error: startError } = await supabase.rpc("start_mission_protection", {
      p_mission_id: missionId,
      p_entered_code: enteredCode,
    });
    setBusy(false);
    if (startError) {
      setError(
        isCertificateRefusal(startError)
          ? t("agentApp.certificateRefused")
          : isNotTeamLeadRefusal(startError)
            ? t("agentApp.notTeamLead")
            : startError.message
      );
      return;
    }
    load();
  }

  /** Round trip: the agent marks the moment they set off back. */
  async function startReturn() {
    if (!missionId) return;
    setBusy(true);
    setError(null);
    const { error: returnError } = await supabase.rpc("start_mission_return", { p_mission_id: missionId });
    setBusy(false);
    if (returnError) {
      setError(returnError.message);
      return;
    }
    await load();
  }

  async function sendCompletionReport() {
    if (!missionId) return;
    setBusy(true);
    setError(null);
    const { error: completeError } = await supabase.rpc("complete_mission", {
      p_mission_id: missionId,
      p_summary: summary || undefined,
    });
    if (completeError) {
      setBusy(false);
      setError(isNotTeamLeadRefusal(completeError) ? t("agentApp.notTeamLead") : completeError.message);
      return;
    }

    // The capture amount was already computed and persisted by
    // complete_mission() (real duration, capped at the original
    // authorization) — this just tells Stripe to actually capture it.
    // A failure here is logged but doesn't block the agent from
    // finishing their shift; the capture can be retried from the admin
    // payments screen.
    try {
      await captureMissionPayment(missionId);
    } catch (captureError) {
      console.error("capture-mission-payment failed:", captureError);
    }

    if (session) {
      await supabase.from("agents").update({ is_available: true }).eq("id", session.user.id);
    }
    setBusy(false);
    router.replace("/agent");
  }

  if (!brief) {
    return (
      <View style={s.container}>
        <ActivityIndicator color="#C9A227" />
      </View>
    );
  }

  if (sosEventId) {
    return (
      <View style={s.container}>
        <ScrollView contentContainerStyle={s.scroll}>
          <Text style={[s.title, { color: "#E5484D" }]}>{t("sos.sentPill")}</Text>
          <Text style={s.intro}>{t("sos.agentBody")}</Text>
          <Text style={s.note}>{t("legal.not112")}</Text>
          <Pressable style={s.button} onPress={cancelEmergency}>
            <Text style={s.buttonText}>{t("sos.cancelFalse")}</Text>
          </Pressable>
        </ScrollView>
      </View>
    );
  }

  if (reviewing) {
    return (
      <View style={s.container}>
        <ScrollView contentContainerStyle={s.scroll}>
          {/* Was agentApp.doneTitle filled with the CLIENT's name — a
              greeting to the agent addressed to the wrong person, and
              "Bună treabă, ." when the client had no name on file. */}
          <Text style={s.title}>{t("agentApp.doneTitleNoName")}</Text>
          <Text style={s.note}>{t("agentApp.doneNote")}</Text>
          <Text style={s.label}>
            {t("agentApp.incidents")}: {incidentCount > 0 ? incidentCount : t("agentApp.none")}
          </Text>
          <TextInput
            style={[s.input, { minHeight: 96 }]}
            multiline
            value={summary}
            onChangeText={setSummary}
            placeholder={t("agentApp.doneNote")}
            placeholderTextColor="#6B7178"
          />
          {error ? <Text style={s.error}>{error}</Text> : null}
          <Pressable style={[s.button, busy && s.buttonDisabled]} onPress={sendCompletionReport} disabled={busy}>
            {busy ? <ActivityIndicator color="#161307" /> : <Text style={s.buttonText}>{t("agentApp.sendReport")}</Text>}
          </Pressable>
        </ScrollView>
      </View>
    );
  }

  const soldByTime = TIME_SERVICES.has(brief.service_key);
  const bookedHours = Number(brief.duration_hours ?? 0) + (soldByTime ? brief.paid_extension_hours : 0);
  const timeStatus =
    brief.mission_status === "active" && soldByTime && brief.started_at && brief.duration_hours
      ? bookedTimeStatus({
          startedAt: new Date(brief.started_at),
          bookedHours: Number(brief.duration_hours),
          paidExtensionHours: brief.paid_extension_hours,
          now: new Date(nowMs),
        })
      : null;
  // Where one tap on "Navighează" leads right now, if anywhere.
  const navigationLeg = agentNavigationLeg({
    status: brief.mission_status,
    hasDestination: Boolean(brief.destination_address),
    returnStarted: Boolean(brief.round_trip_requested && brief.return_started_at),
  });
  const navigation =
    navigationLeg === null
      ? null
      : navigationLinks(
          navigationLeg === "destination"
            ? { point: routeInfo?.destination, address: brief.destination_address }
            : { point: routeInfo?.origin, address: brief.pickup_address }
        );
  const showMap = liveNow && Boolean(routeInfo?.origin || ownPosition);
  // In the unit the client booked in: minutes for an Escort up to two
  // hours, hours past that and for Hourly.
  const formatAmount = (amount: TimeAmount): string =>
    amount.unit === "mixed"
      ? t("quote.hoursAndMinutes", {
          hours: t("quote.hourCount", { count: amount.hours }),
          minutes: t("quote.minuteCount", { count: amount.minutes }),
        })
      : t(amount.unit === "minutes" ? "quote.minuteCount" : "quote.hourCount", { count: amount.count });
  const formatBooked = (hours: number) => formatAmount(timeAmount(hours, brief.service_key === "escort"));
  // The stage and the service, for the card at the top: "Ești pe drum
  // spre client" and "Însoțire · 60 de minute · Pe jos / la locație".
  const stageKey = AGENT_MISSION_STATUS_KEY[brief.mission_status];
  const serviceLine = [
    SERVICE_TITLE_KEY[brief.service_key] ? t(SERVICE_TITLE_KEY[brief.service_key]) : null,
    soldByTime && brief.duration_hours ? formatBooked(Number(brief.duration_hours)) : null,
    AGENT_MOBILITY_KEY[brief.mobility] ? t(AGENT_MOBILITY_KEY[brief.mobility]) : null,
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <View style={s.container}>
      <ScrollView contentContainerStyle={s.scroll}>
        <Text style={s.title}>{t("agentApp.briefTitle")}</Text>

        {/* Where the mission stands and what it is, before anything
            else: the stage was said only by the label of the button far
            down the screen, and the service not at all (agent pass,
            2026-12-22). */}
        {stageKey ? (
          <View style={s.card}>
            <Text style={s.label}>{t("agentApp.stageLabel")}</Text>
            <Text style={s.cardTitle}>{t(stageKey)}</Text>
            {serviceLine ? <Text style={s.cardDesc}>{serviceLine}</Text> : null}
          </View>
        ) : null}

        {teamMission ? (
          <MissionTeamCard team={team} agentCount={brief.agent_count} accepted={brief.team_accepted} />
        ) : null}
        {teamRole === "waiting" ? (
          <>
            <Banner tone="info" title={t("agentApp.teamWaitingTitle")}>
              {t("agentApp.teamWaitingBody")}
            </Banner>
            {confirmLeave ? (
              <>
                <Text style={s.note}>{t("agentApp.teamLeaveConfirm")}</Text>
                <Pressable style={[s.button, busy && s.buttonDisabled]} onPress={leaveTeam} disabled={busy}>
                  {busy ? <ActivityIndicator color="#161307" /> : <Text style={s.buttonText}>{t("agentApp.teamLeaveYes")}</Text>}
                </Pressable>
                <Pressable style={s.ghostButton} onPress={() => setConfirmLeave(false)}>
                  <Text style={s.ghostButtonText}>{t("agentApp.teamLeaveNo")}</Text>
                </Pressable>
              </>
            ) : (
              <Pressable style={s.ghostButton} onPress={() => setConfirmLeave(true)}>
                <Text style={s.ghostButtonText}>{t("agentApp.teamLeave")}</Text>
              </Pressable>
            )}
          </>
        ) : null}
        {teamMission && teamRole !== "waiting" && liveNow ? (
          <Text style={s.note}>{t(leads ? "agentApp.teamLeadNote" : "agentApp.teamMemberNote")}</Text>
        ) : null}

        {/* What the client booked, against the clock. The client is asked
            in their own app whether to extend; the agent sees the same
            moment here, and sees the new end if the client does extend. */}
        {timeStatus ? (
          <>
            {timeStatus.phase === "over" ? (
              <Banner tone="warn" title={t("agentApp.timeOverTitle")}>
                {t("agentApp.timeOver")}
              </Banner>
            ) : timeStatus.phase === "ending" ? (
              <Banner tone="info" title={t("agentApp.endingSoonTitle")}>
                {t("agentApp.endingSoon")}
              </Banner>
            ) : null}
            <View style={s.card}>
              <Text style={s.label}>{t("agentApp.bookedTime")}</Text>
              <Text style={s.cardTitle}>
                {t("agentApp.bookedUntil", {
                  duration: formatBooked(bookedHours),
                  time: formatTime(timeStatus.endsAt),
                })}
              </Text>
              {timeStatus.phase === "over" ? null : (
                <Text style={s.cardDesc}>
                  {t("agentApp.timeLeft", { minutes: t("quote.minuteCount", { count: timeStatus.minutesLeft }) })}
                </Text>
              )}
              {brief.paid_extension_hours > 0 ? (
                <Text style={s.cardDesc}>
                  {t("agentApp.clientExtended", { duration: formatAmount(extensionStepAmount(brief.paid_extension_hours)) })}
                </Text>
              ) : null}
            </View>
          </>
        ) : null}

        <View style={s.card}>
          {brief.client_full_name ? (
            <>
              <Text style={s.label}>{t("agentApp.client")}</Text>
              <Text style={s.cardTitle}>{brief.client_full_name}</Text>
            </>
          ) : null}
          {/* Who is protected, when the client booked for someone else,
              and how many people — the agent needs both before arriving. */}
          {brief.protected_person_name ? (
            <>
              <Text style={s.label}>{t("agentApp.protectedPerson")}</Text>
              <Text style={s.cardDesc}>
                {brief.protected_person_relation && PERSON_RELATION_KEY[brief.protected_person_relation]
                  ? `${brief.protected_person_name} · ${t(PERSON_RELATION_KEY[brief.protected_person_relation])}`
                  : brief.protected_person_name}
              </Text>
            </>
          ) : null}
          {brief.party_size ? (
            <>
              <Text style={s.label}>{t("agentApp.partySize")}</Text>
              <Text style={s.cardDesc}>{t("booking.partyCount", { count: brief.party_size })}</Text>
            </>
          ) : null}
          {describeAddons(brief, t).length > 0 ? (
            <>
              <Text style={s.label}>{t("agentApp.addons")}</Text>
              {describeAddons(brief, t).map((line) => (
                <Text style={s.cardDesc} key={line}>
                  {line}
                </Text>
              ))}
            </>
          ) : null}
          {brief.pickup_address ? (
            <>
              {/* A ride has a pickup; an Escort or a Dedicated agent, a place to meet. */}
              <Text style={s.label}>
                {t(brief.service_key === "protect_ride" ? "agentApp.pickup" : "agentApp.meetingPlace")}
              </Text>
              <Text style={s.cardDesc}>{brief.pickup_address}</Text>
              {brief.pickup_details ? <Text style={s.cardDesc}>{brief.pickup_details}</Text> : null}
              {brief.pickup_lat !== null && brief.pickup_lng !== null ? (
                <Text style={s.note}>{t("agentApp.pickupExactPoint")}</Text>
              ) : null}
            </>
          ) : null}
          {brief.destination_address ? (
            <>
              <Text style={s.label}>{t("agentApp.destination")}</Text>
              <Text style={s.cardDesc}>{brief.destination_address}</Text>
              {brief.destination_details ? <Text style={s.cardDesc}>{brief.destination_details}</Text> : null}
            </>
          ) : null}
          {/* The code is for the meeting. Once protection has started it
              has done its work and only takes room. */}
          {brief.verification_code && brief.mission_status !== "active" ? (
            <>
              <Text style={s.label}>{t("agentApp.code")}</Text>
              <Text style={s.quoteTotal}>{brief.verification_code}</Text>
              <Text style={s.note}>{t("agentApp.codeHint")}</Text>
            </>
          ) : null}
          <Text style={s.label}>{t("agentApp.context")}</Text>
          <Text style={s.cardDesc}>
            {CONTEXT_KIND_KEY[brief.context_kind] ? t(CONTEXT_KIND_KEY[brief.context_kind]) : brief.context_kind}
            {brief.context_details ? ` — ${brief.context_details}` : ""}
          </Text>
          {brief.mobility === "client_vehicle" ? (
            <>
              <Text style={s.label}>{t("agentApp.rules")}</Text>
              <Text style={s.cardDesc}>{t("booking.clientVehRules")}</Text>
            </>
          ) : null}
        </View>

        {/* The agent's own map: where the client is, where they are
            going, and the agent's own dot once the mission is under way.
            It is an aid: when the addresses cannot be placed, the brief
            above still has them in words. */}
        {showMap ? (
          <Map
            height={220}
            labels={mapLabels(t)}
            markers={[
              ...(routeInfo?.origin
                ? [{ id: "origin", kind: "origin" as const, lat: routeInfo.origin.lat, lng: routeInfo.origin.lng }]
                : []),
              ...(routeInfo?.destination
                ? [
                    {
                      id: "destination",
                      kind: "destination" as const,
                      lat: routeInfo.destination.lat,
                      lng: routeInfo.destination.lng,
                    },
                  ]
                : []),
              ...(ownPosition ? [{ id: "agent", kind: "agent" as const, lat: ownPosition.lat, lng: ownPosition.lng }] : []),
            ]}
            encodedPolyline={routeInfo?.polyline ?? null}
          />
        ) : null}

        {/* Turn-by-turn directions are the maps app's job, not ours: one
            tap hands over the place and nothing else (see
            @protego/domain navigationLinks). The status stays here. */}
        {navigationLeg && navigation ? (
          <>
            <Text style={s.label}>{t(NAVIGATION_LABEL_KEY[navigationLeg])}</Text>
            <View style={{ flexDirection: "row", gap: 8 }}>
              <Pressable
                style={[s.ghostButton, { flex: 1 }]}
                accessibilityRole="link"
                accessibilityLabel={`${t(NAVIGATION_LABEL_KEY[navigationLeg])} · Google Maps`}
                onPress={() => void Linking.openURL(navigation.googleMaps)}
              >
                <Text style={s.ghostButtonText}>Google Maps</Text>
              </Pressable>
              <Pressable
                style={[s.ghostButton, { flex: 1 }]}
                accessibilityRole="link"
                accessibilityLabel={`${t(NAVIGATION_LABEL_KEY[navigationLeg])} · Waze`}
                onPress={() => void Linking.openURL(navigation.waze)}
              >
                <Text style={s.ghostButtonText}>Waze</Text>
              </Pressable>
            </View>
            <Text style={s.note}>{t("agentApp.navNote")}</Text>
          </>
        ) : null}

        {error ? <Text style={s.error}>{error}</Text> : null}

        {leads && brief.mission_status === "assigned" ? (
          <Pressable style={[s.button, busy && s.buttonDisabled]} onPress={() => advanceStatus("enroute")} disabled={busy}>
            {busy ? <ActivityIndicator color="#161307" /> : <Text style={s.buttonText}>{t("agentApp.goToClient")}</Text>}
          </Pressable>
        ) : null}

        {leads && brief.mission_status === "enroute" ? (
          <Pressable style={[s.button, busy && s.buttonDisabled]} onPress={() => advanceStatus("arrived")} disabled={busy}>
            {busy ? <ActivityIndicator color="#161307" /> : <Text style={s.buttonText}>{t("agentApp.statusArrived")}</Text>}
          </Pressable>
        ) : null}

        {leads && brief.mission_status === "arrived" ? (
          <>
            {brief.mobility === "client_vehicle" && checklist ? (
              <View style={s.card}>
                <Text style={s.cardTitle}>{t("agentApp.checkTitle")}</Text>
                <Text style={s.cardDesc}>{t("agentApp.checkIntro")}</Text>
                <Text style={s.label}>
                  {t("agentApp.consent")}: {checklist.consent_signed_at ? t("agentApp.consentSigned") : "—"}
                </Text>
                <Text style={s.label}>
                  {t("agentApp.insurance")}: {checklist.insurance_confirmed ? t("agentApp.insuranceValid") : "—"}
                </Text>
                <Text style={s.label}>{t("agentApp.photosRequired")}</Text>
                <View style={s.row}>
                  {VEHICLE_CHECKLIST_PHOTO_KEYS.map((key) => (
                    <Pressable
                      key={key}
                      style={[s.chip, checklist.photos[key] && s.chipSelected]}
                      onPress={() => togglePhoto(key)}
                    >
                      <Text style={s.chipText}>
                        {checklist.photos[key] ? "✓ " : ""}
                        {t(PHOTO_LABEL_KEY[key])}
                      </Text>
                    </Pressable>
                  ))}
                </View>
                <Text style={s.note}>{t("agentApp.photosNote")}</Text>
              </View>
            ) : null}

            <TextInput
              style={s.input}
              placeholder={t("agentApp.code")}
              placeholderTextColor="#6B7178"
              value={enteredCode}
              onChangeText={setEnteredCode}
              maxLength={4}
              keyboardType="number-pad"
            />
            <Pressable
              style={[s.button, (busy || !checklistComplete || enteredCode.length !== 4) && s.buttonDisabled]}
              onPress={startProtection}
              disabled={busy || !checklistComplete || enteredCode.length !== 4}
            >
              {busy ? <ActivityIndicator color="#161307" /> : <Text style={s.buttonText}>{t("agentApp.statusStart")}</Text>}
            </Pressable>
          </>
        ) : null}

        {/* Round trip: one tap when they set off back, so the client and
            the dispatcher see where the mission stands. Ending the
            mission stays available either way. */}
        {leads && brief.mission_status === "active" && brief.round_trip_requested && !brief.return_started_at ? (
          <>
            <Text style={s.note}>{t("agentApp.returnPendingNote")}</Text>
            <Pressable style={s.button} onPress={startReturn} disabled={busy}>
              <Text style={s.buttonText}>{t("agentApp.startReturn")}</Text>
            </Pressable>
          </>
        ) : null}
        {brief.mission_status === "active" && brief.round_trip_requested && brief.return_started_at ? (
          <Banner tone="info" title={t("agentApp.returnStartedTitle")}>
            {t("agentApp.returnStartedBody", {
              time: new Date(brief.return_started_at).toLocaleTimeString(i18n.language, {
                hour: "2-digit",
                minute: "2-digit",
              }),
            })}
          </Banner>
        ) : null}

        {brief.mission_status === "active" ? (
          <>
            {leads ? (
              <Pressable
                style={brief.round_trip_requested && !brief.return_started_at ? s.ghostButton : s.button}
                onPress={() => setReviewing(true)}
              >
                <Text style={brief.round_trip_requested && !brief.return_started_at ? s.ghostButtonText : s.buttonText}>
                  {t("agentApp.statusEnd")}
                </Text>
              </Pressable>
            ) : null}
            <Pressable style={s.ghostButton} onPress={() => router.push(`/agent/mission/${missionId}/incident`)}>
              <Text style={s.ghostButtonText}>{t("agentApp.incidentTitle")}</Text>
            </Pressable>
          </>
        ) : null}

        {leads && ["assigned", "enroute", "arrived", "active"].includes(brief.mission_status) ? (
          <Text style={s.note}>{t("agentApp.statusHint")}</Text>
        ) : null}

        {/* The client's map shows nothing for this agent: say so, and how to fix it. */}
        {tracking && locationState !== null && locationState !== "ok" ? (
          <Banner tone="warn" title={t("agentApp.locationOffTitle")}>
            {t("agentApp.locationOffBody")}
          </Banner>
        ) : null}

        {/* Ended while this screen was open: a dispatcher ended it in the
            agent's place (the agent's own ending leaves this screen). It
            used to show the note of the report step, "review and send",
            with nothing to send and no way back. */}
        {brief.mission_status === "done" ? (
          <>
            <Banner tone="info" title={t("agentApp.endedTitle")}>
              {t("agentApp.endedBody")}
            </Banner>
            <Pressable style={s.ghostButton} onPress={() => router.replace("/agent")}>
              <Text style={s.ghostButtonText}>{t("agentApp.backHome")}</Text>
            </Pressable>
          </>
        ) : null}

        {/* Closed by a dispatcher while the agent was on it. */}
        {brief.mission_status === "cancelled_dispatcher" ? (
          <>
            <Banner tone="warn" title={t("agentApp.closedTitle")}>
              {t("agentApp.closedBody")}
            </Banner>
            <Pressable style={s.ghostButton} onPress={() => router.replace("/agent")}>
              <Text style={s.ghostButtonText}>{t("agentApp.backHome")}</Text>
            </Pressable>
          </>
        ) : null}

        {["assigned", "enroute", "arrived", "active"].includes(brief.mission_status) ? (
          <>
            <Text style={s.label}>{t("chat.monitored")}</Text>
            <View style={{ gap: 8 }}>
              {messages.map((message) => (
                <View key={message.id} style={[s.card, message.sender_id === session?.user.id ? s.cardSelected : null]}>
                  <Text style={s.cardDesc}>{message.body}</Text>
                </View>
              ))}
            </View>
            <TextInput
              style={s.input}
              placeholder={t("chat.placeholder")}
              placeholderTextColor="#6B7178"
              value={messageBody}
              onChangeText={setMessageBody}
            />
            <Pressable style={s.button} onPress={sendMessage}>
              <Text style={s.buttonText}>{t("chat.send")}</Text>
            </Pressable>

            <Text style={s.note}>{t("legal.not112")}</Text>
            <HoldPressable
              accessibilityRole="button"
              accessibilityLabel={t("sos.holdLabel")}
              style={{
                alignSelf: "center",
                width: 58,
                height: 58,
                borderRadius: 29,
                backgroundColor: "#E5484D",
                alignItems: "center",
                justifyContent: "center",
                marginTop: 16,
                opacity: 0.5 + sosHoldProgress * 0.5,
              }}
              onPressIn={() => {
                const start = Date.now();
                sosHoldInterval.current = setInterval(() => {
                  const elapsed = Date.now() - start;
                  setSosHoldProgress(Math.min(1, elapsed / 3000));
                  if (elapsed >= 3000) {
                    if (sosHoldInterval.current) clearInterval(sosHoldInterval.current);
                    sosHoldInterval.current = null;
                    setSosHoldProgress(0);
                    triggerEmergency();
                  }
                }, 100);
              }}
              onPressOut={() => {
                if (sosHoldInterval.current) clearInterval(sosHoldInterval.current);
                sosHoldInterval.current = null;
                setSosHoldProgress(0);
              }}
            >
              <Text style={{ color: "#fff", fontWeight: "800", fontSize: 12 }}>SOS</Text>
            </HoldPressable>
          </>
        ) : null}
      </ScrollView>
    </View>
  );
}

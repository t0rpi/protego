import { useCallback, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Keyboard,
  Linking,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTranslation } from "react-i18next";
import {
  agentNavigationLeg,
  bookedTimeStatus,
  paidTimeStage,
  extensionStepAmount,
  agentAtTheWheel,
  isCertificateRefusal,
  isDrivingLicenceRefusal,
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
import { Banner, HoldPressable, Map, tokens, ui } from "@protego/ui";
import { MissionChat, type MissionChatMessage } from "../../../../lib/mission-chat";
import { MissionTeamCard, useMissionTeam } from "../../../../lib/mission-team";
import { describeAddons } from "../../../../lib/addons";
import { formatTime } from "../../../../lib/format";
import { supabase } from "../../../../lib/supabase";
import { mapLabels } from "../../../../lib/maps";
import { useAuth } from "../../../../lib/auth-context";
import { captureMissionPayment } from "../../../../lib/payments";
import { getCurrentDevicePosition, type DevicePositionResult } from "../../../../lib/gps-location";
import { pocketTrackedMission, startMissionTracking, stopMissionTracking } from "../../../../lib/mission-tracking";
import { useMissionRoute } from "../../../../lib/use-mission-route";
import { bookingStyles as s } from "../../../../lib/booking-styles";
import {
  AGENT_MISSION_STATUS_KEY,
  AGENT_MOBILITY_KEY,
  AT_THE_WHEEL_KEY,
  CONTEXT_KIND_KEY,
  PERSON_RELATION_KEY,
  SERVICE_TITLE_KEY,
} from "../../../../lib/enum-labels";

interface Brief {
  mission_status: string;
  mobility: string;
  /** With the client's own car: the client is at the wheel, not the agent. */
  client_drives: boolean;
  /** Whether the company has this agent's driving licence verified and unexpired. */
  can_drive: boolean;
  /** The city of the mission: the paid reserve is a setting of the service in that city. */
  city: string | null;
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
  /** Where the way back ends, when that is not the pickup place. */
  return_address: string | null;
  return_lat: number | null;
  return_lng: number | null;
  return_distance_km: number | null;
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

type ChatMessage = MissionChatMessage;

/** How many of the others' messages the agent has seen, per mission, while the app stays open. */
const seenByMission: Record<string, number> = {};
/** How long the SOS button is held before the alert goes. */
const SOS_HOLD_MS = 3000;
/** The alert waits this long, at most, for the position asked for when the hold began. */
const SOS_POSITION_WAIT_MS = 1000;
/** How often the conversation is re-read while the mission is under way. */
const CHAT_REFRESH_MS = 5000;

/** Which wording the navigation line gets, by the part of the mission the agent is travelling on. */
const NAVIGATION_LABEL_KEY = {
  pickup: "agentApp.navToClient",
  destination: "agentApp.navToDestination",
  return: "agentApp.navBack",
  // The way back that ends at another address than the pickup place.
  returnElsewhere: "agentApp.navBackElsewhere",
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
  // `accepted`: the offer was accepted a moment ago and led here.
  const { missionId, accepted } = useLocalSearchParams<{ missionId: string; accepted?: string }>();
  const { session } = useAuth();

  const [brief, setBrief] = useState<Brief | null>(null);
  const [checklist, setChecklist] = useState<Checklist | null>(null);
  const [enteredCode, setEnteredCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reviewing, setReviewing] = useState(false);
  const [summary, setSummary] = useState("");
  const [incidentCount, setIncidentCount] = useState(0);
  const insets = useSafeAreaInsets();
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [messageBody, setMessageBody] = useState("");
  // The conversation has a screen of its own, opened from "Mesaj" (as
  // on the client's side); the button counts what has not been read.
  const [chatOpen, setChatOpen] = useState(false);
  const [seenMessages, setSeenMessages] = useState(() => seenByMission[missionId ?? ""] ?? 0);
  const markMessagesSeen = (count: number) => {
    if (missionId) seenByMission[missionId] = count;
    setSeenMessages(count);
  };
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
  const [reserveHours, setReserveHours] = useState<number | null>(null);
  const sosHoldInterval = useRef<ReturnType<typeof setInterval> | null>(null);
  // Where the agent is, asked for when the SOS hold begins so that it is
  // there when the hold ends.
  const sosAskedPosition = useRef<Promise<{ lat: number; lng: number } | null> | null>(null);
  const paidExtensionHours = useRef(0);

  const loadMessages = useCallback(async () => {
    if (!missionId) return;
    const { data: chat, error: chatError } = await supabase
      .from("mission_chat_messages")
      .select("id, sender_id, body, created_at")
      .eq("mission_id", missionId)
      .order("created_at", { ascending: true });
    // A reading that fails keeps the conversation that is on screen.
    if (!chatError) setMessages(chat ?? []);
  }, [missionId]);

  const load = useCallback(async () => {
    if (!missionId) return;
    const { data } = await supabase
      .from("agent_mission_briefs")
      .select(
        "mission_status, mobility, pickup_address, pickup_lat, pickup_lng, destination_address, pickup_details, destination_details, verification_code, context_kind, context_details, client_full_name, party_size, protected_person_name, protected_person_relation, wait_at_destination_minutes, accompany_inside_minutes, route_stop_requested, round_trip_requested, return_started_at, service_key, duration_hours, started_at, paid_extensions, agent_count, team_accepted, is_team_lead, client_drives, can_drive, return_address, return_lat, return_lng, return_distance_km, city"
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
            client_drives: data.client_drives ?? false,
            can_drive: data.can_drive ?? false,
            city: data.city ?? null,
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
            return_address: data.return_address ?? null,
            return_lat: data.return_lat ?? null,
            return_lng: data.return_lng ?? null,
            return_distance_km: data.return_distance_km ?? null,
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

    // The consent and the photos are for an agent at the wheel of the
    // client's car; when the client drives there is nothing to check.
    if (data?.mobility === "client_vehicle" && !data.client_drives) {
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

    await loadMessages();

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
  }, [missionId, session, loadMessages]);

  // The interval the client holds in reserve past the booked time
  // (pricing_config.hold_extra_hours): read once for a mission sold by
  // time, never written here as a number.
  const reserveService = brief && TIME_SERVICES.has(brief.service_key) ? brief.service_key : null;
  const reserveCity = brief?.city ?? null;
  useEffect(() => {
    if (!reserveService || !reserveCity) return;
    let cancelled = false;
    supabase
      .from("pricing_config")
      .select("hold_extra_hours, services!inner(key)")
      .eq("services.key", reserveService)
      .eq("city", reserveCity)
      .maybeSingle()
      .then(({ data }) => {
        if (cancelled || !data) return;
        const reserve = Number(data.hold_extra_hours);
        setReserveHours(Number.isFinite(reserve) ? reserve : null);
      });
    return () => {
      cancelled = true;
    };
  }, [reserveService, reserveCity]);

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
  // The conversation is read more often than the rest: a line from the
  // client ("sunt la intrarea din spate") should not wait a quarter of
  // a minute to show on "Mesaj".
  useFocusEffect(
    useCallback(() => {
      if (!liveNow) return;
      const interval = setInterval(() => {
        void loadMessages();
      }, CHAT_REFRESH_MS);
      return () => clearInterval(interval);
    }, [loadMessages, liveNow])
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
  // True while the phone itself follows the mission (Android, see
  // lib/mission-tracking.ts): the position then goes out from there,
  // also with the phone locked, and this screen only reads it for its
  // own map so the same point is not sent twice.
  const pocketTracking = useRef(false);
  useEffect(() => {
    if (!missionId || !tracking) return;
    let cancelled = false;
    async function report() {
      const position = await getCurrentDevicePosition({ fresh: true });
      if (cancelled) return;
      setLocationState(position.status);
      if (position.status !== "ok") return;
      setOwnPosition({ lat: position.lat, lng: position.lng });
      // The location is allowed and the app is in front: the moment the
      // phone lets a mission be followed from the pocket.
      if (!pocketTracking.current) {
        const started = await startMissionTracking(missionId as string, {
          title: t("agentApp.pocketTitle"),
          body: t("agentApp.pocketBody"),
        });
        if (cancelled) return;
        pocketTracking.current = started === "started";
      }
      if (pocketTracking.current) return;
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
  }, [missionId, tracking, t]);

  // The mission is known and is no longer followed (it ended, it was
  // cancelled, or this agent is not the one whose position is shown):
  // the phone stops sending. Leaving this screen does not stop it; the
  // mission goes on with the phone in a pocket.
  const followedNoMore = Boolean(brief) && !tracking;
  useEffect(() => {
    if (!followedNoMore) return;
    pocketTracking.current = false;
    // Only this mission's: looking at an older mission must not stop
    // the one that is under way.
    if (pocketTrackedMission() === missionId) void stopMissionTracking();
  }, [followedNoMore, missionId]);

  async function sendMessage() {
    if (!missionId || !session || !messageBody.trim()) return;
    const { error: sendError } = await supabase
      .from("mission_chat_messages")
      .insert({ mission_id: missionId, sender_id: session.user.id, body: messageBody });
    if (!sendError) {
      setMessageBody("");
      void loadMessages();
    }
  }

  function startSosHold() {
    const start = Date.now();
    setSosHoldProgress(0);
    // Only if location is already allowed: a permission question under
    // the finger would break the hold.
    sosAskedPosition.current = getCurrentDevicePosition({ fresh: true, quiet: true }).then(
      (result) => (result.status === "ok" ? { lat: result.lat, lng: result.lng } : null),
      () => null
    );
    sosHoldInterval.current = setInterval(() => {
      const elapsed = Date.now() - start;
      setSosHoldProgress(Math.min(1, elapsed / SOS_HOLD_MS));
      if (elapsed >= SOS_HOLD_MS) {
        cancelSosHold();
        void triggerEmergency();
      }
    }, 100);
  }

  function cancelSosHold() {
    if (sosHoldInterval.current) clearInterval(sosHoldInterval.current);
    sosHoldInterval.current = null;
    setSosHoldProgress(0);
  }

  async function triggerEmergency() {
    if (!missionId) return;
    // The alert carries where the agent is: the reading asked for when
    // the hold began, if it has come, otherwise the last one sent for
    // the map. Until 2026-12-23 the agent's alert went with no position
    // at all, and one that failed to go said nothing.
    const asked = await Promise.race([
      sosAskedPosition.current ?? Promise.resolve(null),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), SOS_POSITION_WAIT_MS)),
    ]);
    const where = asked ?? ownPosition;
    const { data, error: sosError } = await supabase.rpc("trigger_sos", {
      p_mission_id: missionId,
      p_lat: where?.lat ?? undefined,
      p_lng: where?.lng ?? undefined,
    });
    if (sosError) {
      setError(t("agentApp.sosFailed"));
      return;
    }
    setSosEventId(data);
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
      // this file's header comment).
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
      // The agent's two digits and the two the client said.
      p_entered_code: `${(brief?.verification_code ?? "").slice(0, 2)}${enteredCode}`,
    });
    setBusy(false);
    if (startError) {
      setError(
        isCertificateRefusal(startError)
          ? t("agentApp.certificateRefused")
          : isDrivingLicenceRefusal(startError)
            ? t("agentApp.licenceRefused")
            : isNotTeamLeadRefusal(startError)
            ? t("agentApp.notTeamLead")
            : startError.message.includes("verification code does not match")
              ? t("agentApp.codeWrong")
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
  // Past the booked end: inside the reserve the client paid for, or
  // past that too (2026-12-24).
  const paidTime = timeStatus ? paidTimeStage(timeStatus, reserveHours) : null;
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
            : navigationLeg === "return" && brief.return_address
              ? {
                  point:
                    brief.return_lat !== null && brief.return_lng !== null
                      ? { lat: Number(brief.return_lat), lng: Number(brief.return_lng) }
                      : null,
                  address: brief.return_address,
                }
              : { point: routeInfo?.origin, address: brief.pickup_address }
        );
  const navigationLabelKey =
    navigationLeg === "return" && brief.return_address ? "returnElsewhere" : navigationLeg;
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

  const atTheWheel = agentAtTheWheel({
    mobility: brief.mobility,
    clientDrives: brief.client_drives,
    agentCount: brief.agent_count,
    agentCanDrive: brief.can_drive,
  });

  const ownId = session?.user.id;
  const othersMessages = messages.filter((message) => message.sender_id !== ownId).length;
  const unread = Math.max(0, othersMessages - seenMessages);

  if (chatOpen && liveNow) {
    return (
      <MissionChat
        messages={messages}
        ownId={ownId}
        draft={messageBody}
        onDraftChange={setMessageBody}
        onSend={sendMessage}
        emptyText={t("agentApp.chatEmpty")}
        onBack={() => {
          markMessagesSeen(othersMessages);
          setChatOpen(false);
        }}
      />
    );
  }

  // The code works both ways (2026-12-23). The agent says the first two
  // digits, so the client knows this is their agent; the client says
  // the last two, and only with them does protection start. The agent's
  // screen showed the whole code and the agent typed it back: nothing
  // proved the two had met. (The server still hands the whole code to
  // this app; the lock on the server is the next step.)
  const codeToSay = (brief.verification_code ?? "").slice(0, 2);

  // The lead, arrived: the step of the code (and of the photos, in the
  // client's vehicle) is the task of this stage and sits right under it.
  const atMeeting = leads && brief.mission_status === "arrived";
  const codeReady = enteredCode.length === 2;
  const awaitingReturn =
    brief.mission_status === "active" && Boolean(brief.round_trip_requested) && !brief.return_started_at;
  // The step this agent takes next, if there is one. One button, always
  // in the same place at the bottom of the screen: it used to follow the
  // brief, the map and the navigation, a screen and a half down (agent
  // pass, 2026-12-22, point 8).
  const primary: { label: string; onPress: () => void; disabled?: boolean; why?: string } | null = !leads
    ? null
    : brief.mission_status === "assigned"
      ? { label: t("agentApp.goToClient"), onPress: () => void advanceStatus("enroute") }
      : brief.mission_status === "enroute"
        ? { label: t("agentApp.statusArrived"), onPress: () => void advanceStatus("arrived") }
        : brief.mission_status === "arrived"
          ? {
              label: t("agentApp.statusStart"),
              onPress: () => void startProtection(),
              disabled: !checklistComplete || !codeReady,
              why: !checklistComplete
                ? t("agentApp.startNeedsPhotos")
                : !codeReady
                  ? t("agentApp.startNeedsCode")
                  : undefined,
            }
          : brief.mission_status === "active"
            ? awaitingReturn
              ? { label: t("agentApp.startReturn"), onPress: () => void startReturn() }
              : { label: t("agentApp.statusEnd"), onPress: () => setReviewing(true) }
            : null;
  const primaryOff = busy || Boolean(primary?.disabled);

  return (
    <View style={s.container}>
      <ScrollView contentContainerStyle={s.scroll} keyboardShouldPersistTaps="handled">
        <Text style={s.title}>{t("agentApp.briefTitle")}</Text>

        {/* Where the mission stands and what it is, before anything
            else: the stage was said only by the label of the button far
            down the screen, and the service not at all (agent pass,
            2026-12-22). */}
        {/* Straight from the offer: what the press did. */}
        {accepted === "1" && ["confirmed", "assigned", "enroute"].includes(brief.mission_status) ? (
          <Banner tone="info" title={t("agentApp.acceptedTitle")}>
            {t(brief.mission_status === "enroute" ? "agentApp.acceptedOnTheWay" : "agentApp.accepted")}
          </Banner>
        ) : null}

        {stageKey ? (
          <View style={s.card}>
            <Text style={s.label}>{t("agentApp.stageLabel")}</Text>
            <Text style={s.cardTitle}>{t(stageKey)}</Text>
            {serviceLine ? <Text style={s.cardDesc}>{serviceLine}</Text> : null}
          </View>
        ) : null}

        {/* The client's map shows nothing for this agent: say so, and how to fix it. */}
        {tracking && locationState !== null && locationState !== "ok" ? (
          <Banner tone="warn" title={t("agentApp.locationOffTitle")}>
            {t("agentApp.locationOffBody")}
          </Banner>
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
            {paidTime?.stage === "past_reserve" ? (
              <Banner tone="warn" title={t("agentApp.reserveOverTitle")}>
                {t("agentApp.reserveOver")}
              </Banner>
            ) : timeStatus.phase === "over" ? (
              <Banner tone="warn" title={t("agentApp.timeOverTitle")}>
                {paidTime?.stage === "in_reserve" && paidTime.reserveMinutesLeft !== null
                  ? `${t("agentApp.timeOver")} ${t("agentApp.reserveLeft", {
                      minutes: t("quote.minuteCount", { count: paidTime.reserveMinutesLeft }),
                    })}`
                  : t("agentApp.timeOver")}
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

        {atMeeting ? (
          <>
            {brief.mobility === "client_vehicle" && !brief.client_drives && checklist ? (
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


            <View style={s.card}>
              <Text style={s.label}>{t("agentApp.code")}</Text>
              <Text style={s.quoteTotal}>{codeToSay}</Text>
              <Text style={s.note}>{t("agentApp.codeHint")}</Text>
              <Text style={s.cardDesc}>{t("agentApp.codeConfirm")}</Text>
              <TextInput
                style={s.input}
                placeholder={t("agentApp.code")}
                placeholderTextColor="#6B7178"
                accessibilityLabel={t("agentApp.codeConfirm")}
                value={enteredCode}
                onChangeText={(text) => {
                  setEnteredCode(text);
                  // The second digit is the last: the keyboard goes, and
                  // the button it was covering is there to press.
                  if (text.length === 2) Keyboard.dismiss();
                }}
                maxLength={2}
                keyboardType="number-pad"
              />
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
          {/* A round trip that does not end where it began: the agent
              knows from the brief where the client is to be left. */}
          {brief.round_trip_requested && brief.return_address ? (
            <>
              <Text style={s.label}>{t("agentApp.returnTo")}</Text>
              <Text style={s.cardDesc}>{brief.return_address}</Text>
            </>
          ) : null}
          {/* The code is for the meeting. Once protection has started it
              has done its work and only takes room; while the lead is at
              the meeting it is in the card of that step, above. */}
          {brief.verification_code && brief.mission_status !== "active" && !atMeeting ? (
            <>
              <Text style={s.label}>{t("agentApp.code")}</Text>
              <Text style={s.quoteTotal}>{codeToSay}</Text>
              <Text style={s.note}>{t("agentApp.codeHint")}</Text>
            </>
          ) : null}
          <Text style={s.label}>{t("agentApp.context")}</Text>
          <Text style={s.cardDesc}>
            {CONTEXT_KIND_KEY[brief.context_kind] ? t(CONTEXT_KIND_KEY[brief.context_kind]) : brief.context_kind}
            {brief.context_details ? ` — ${brief.context_details}` : ""}
          </Text>
          {atTheWheel ? (
            <>
              <Text style={s.label}>{t("agentApp.drivesLabel")}</Text>
              <Text style={s.cardDesc}>{t(AT_THE_WHEEL_KEY[atTheWheel])}</Text>
            </>
          ) : null}
          {brief.mobility === "client_vehicle" && !brief.client_drives ? (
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
              // White is the client's, gold is the agent, each with a
              // word under it (the same marks as on the client's map).
              ...(routeInfo?.origin
                ? [
                    {
                      id: "origin",
                      kind: "origin" as const,
                      lat: routeInfo.origin.lat,
                      lng: routeInfo.origin.lng,
                      label: t("agentApp.mapClient"),
                      caption: t("agentApp.mapClient"),
                    },
                  ]
                : []),
              ...(routeInfo?.destination
                ? [
                    {
                      id: "destination",
                      kind: "destination" as const,
                      lat: routeInfo.destination.lat,
                      lng: routeInfo.destination.lng,
                      label: t("agentApp.destination"),
                      caption: t("agentApp.destination"),
                    },
                  ]
                : []),
              ...(ownPosition
                ? [
                    {
                      id: "agent",
                      kind: "agent" as const,
                      lat: ownPosition.lat,
                      lng: ownPosition.lng,
                      label: t("agentApp.mapYou"),
                      caption: t("agentApp.mapYou"),
                    },
                  ]
                : []),
            ]}
            encodedPolyline={routeInfo?.polyline ?? null}
          />
        ) : null}

        {/* Turn-by-turn directions are the maps app's job, not ours: one
            tap hands over the place and nothing else (see
            @protego/domain navigationLinks). The status stays here. */}
        {navigationLeg && navigation ? (
          <>
            <Text style={s.label}>{t(NAVIGATION_LABEL_KEY[navigationLabelKey ?? navigationLeg])}</Text>
            <View style={{ flexDirection: "row", gap: 8 }}>
              <Pressable
                style={[s.ghostButton, { flex: 1 }]}
                accessibilityRole="link"
                accessibilityLabel={`${t(NAVIGATION_LABEL_KEY[navigationLabelKey ?? navigationLeg])} · Google Maps`}
                onPress={() => void Linking.openURL(navigation.googleMaps)}
              >
                <Text style={s.ghostButtonText}>Google Maps</Text>
              </Pressable>
              <Pressable
                style={[s.ghostButton, { flex: 1 }]}
                accessibilityRole="link"
                accessibilityLabel={`${t(NAVIGATION_LABEL_KEY[navigationLabelKey ?? navigationLeg])} · Waze`}
                onPress={() => void Linking.openURL(navigation.waze)}
              >
                <Text style={s.ghostButtonText}>Waze</Text>
              </Pressable>
            </View>
            <Text style={s.note}>{t("agentApp.navNote")}</Text>
          </>
        ) : null}

        {/* Round trip: one tap when they set off back, so the client and
            the dispatcher see where the mission stands. Ending the
            mission stays available either way. */}
        {leads && awaitingReturn ? (
          <>
            <Text style={s.note}>
              {brief.return_address
                ? t("agentApp.returnPendingNoteElsewhere", { address: brief.return_address })
                : t("agentApp.returnPendingNote")}
            </Text>
            <Pressable accessibilityRole="button" style={s.ghostButton} onPress={() => setReviewing(true)}>
              <Text style={s.ghostButtonText}>{t("agentApp.statusEnd")}</Text>
            </Pressable>
          </>
        ) : null}
        {brief.mission_status === "active" && brief.round_trip_requested && brief.return_started_at ? (
          <Banner tone="info" title={t("agentApp.returnStartedTitle")}>
            {t(brief.return_address ? "agentApp.returnStartedBodyElsewhere" : "agentApp.returnStartedBody", {
              time: new Date(brief.return_started_at).toLocaleTimeString(i18n.language, {
                hour: "2-digit",
                minute: "2-digit",
              }),
              address: brief.return_address ?? "",
            })}
          </Banner>
        ) : null}


        {leads && liveNow ? <Text style={s.note}>{t("agentApp.statusHint")}</Text> : null}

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

      </ScrollView>

      {/* What the agent reaches for, always under the thumb: the step of
          the mission, the conversation, the incident report and SOS. The
          SOS button used to be the last thing on the screen, under the
          conversation (agent pass, points 8 to 10). */}
      {liveNow ? (
        <View style={[local.dock, { paddingBottom: Math.max(insets.bottom, tokens.spacing[3]) }]}>
          {error ? <Text style={s.error}>{error}</Text> : null}
          {primary?.why ? <Text style={s.note}>{primary.why}</Text> : null}
          {primary ? (
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ disabled: primaryOff }}
              aria-disabled={primaryOff}
              style={[s.button, primaryOff && s.buttonDisabled]}
              onPress={primary.onPress}
              disabled={primaryOff}
            >
              {busy ? <ActivityIndicator color="#161307" /> : <Text style={s.buttonText}>{primary.label}</Text>}
            </Pressable>
          ) : null}
          <View style={local.dockRow}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={unread > 0 ? t("tracking.messageUnread", { count: unread }) : t("tracking.message")}
              style={local.dockAction}
              onPress={() => {
                markMessagesSeen(othersMessages);
                setChatOpen(true);
              }}
            >
              <Ionicons name="chatbubble-ellipses-outline" size={18} color={tokens.color.base.goldHi} />
              <Text style={local.dockActionText}>{t("tracking.message")}</Text>
              {unread > 0 ? (
                <View style={local.badge}>
                  <Text style={local.badgeText}>{unread}</Text>
                </View>
              ) : null}
            </Pressable>
            {brief.mission_status === "active" ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t("agentApp.incidentTitle")}
                style={local.dockAction}
                onPress={() => router.push(`/agent/mission/${missionId}/incident`)}
              >
                <Ionicons name="document-text-outline" size={18} color={tokens.color.base.goldHi} />
                <Text style={local.dockActionText}>{t("agentApp.incidentShort")}</Text>
              </Pressable>
            ) : null}
            <HoldPressable
              accessibilityRole="button"
              accessibilityLabel={t("sos.holdLabel")}
              style={local.sos}
              onPressIn={startSosHold}
              onPressOut={cancelSosHold}
            >
              {/* The hold, filling from the left: three seconds to the end. */}
              <View style={[local.sosFill, { width: `${Math.round(sosHoldProgress * 100)}%` }]} />
              <Text style={local.sosText}>SOS</Text>
              <Text style={local.sosHint}>{t("agentApp.sosHold")}</Text>
            </HoldPressable>
          </View>
          <Text style={local.dock112}>{t("legal.not112")}</Text>
        </View>
      ) : null}
    </View>
  );
}

const local = StyleSheet.create({
  dock: {
    gap: tokens.spacing[2],
    paddingHorizontal: tokens.spacing.gutter,
    paddingTop: tokens.spacing[3],
    borderTopWidth: tokens.border.width,
    borderTopColor: tokens.color.semantic.border,
    backgroundColor: tokens.color.semantic.surfaceApp,
  },
  dockRow: {
    flexDirection: "row",
    alignItems: "stretch",
    gap: tokens.spacing[2],
  },
  dockAction: {
    flex: 1,
    minWidth: 0,
    minHeight: 52,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    borderRadius: tokens.radius.md,
    borderWidth: tokens.border.width,
    borderColor: tokens.color.semantic.border,
    backgroundColor: tokens.color.semantic.surfaceCard,
  },
  dockActionText: {
    ...ui(700),
    fontSize: tokens.typography.size.small,
    color: tokens.color.semantic.textPrimary,
  },
  badge: {
    position: "absolute",
    top: 6,
    right: 8,
    minWidth: 20,
    height: 20,
    paddingHorizontal: 5,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: tokens.color.base.gold,
  },
  badgeText: {
    ...ui(800),
    fontSize: 11,
    color: tokens.color.semantic.textOnGold,
  },
  sos: {
    flex: 1,
    minWidth: 0,
    minHeight: 52,
    alignItems: "center",
    justifyContent: "center",
    overflow: "hidden",
    borderRadius: tokens.radius.md,
    backgroundColor: tokens.color.base.danger,
  },
  sosFill: {
    position: "absolute",
    left: 0,
    top: 0,
    bottom: 0,
    backgroundColor: "rgba(0, 0, 0, 0.3)",
  },
  sosText: {
    ...ui(800),
    fontSize: 15,
    color: "#fff",
  },
  sosHint: {
    ...ui(600),
    fontSize: 11,
    color: "#fff",
  },
  dock112: {
    ...ui(500),
    fontSize: tokens.typography.size.caption,
    color: tokens.color.semantic.textSecondary,
    textAlign: "center",
  },
});

import { useCallback, useEffect, useRef, useState } from "react";
import { ActivityIndicator, Linking, Pressable, ScrollView, Share, StyleSheet, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import { useTranslation } from "react-i18next";
import {
  acceptsFeedback,
  agentDistance,
  agentStillToMeet,
  arrivalMinutes,
  bookedTimeStatus,
  paidTimeStage,
  chargedTotal,
  clientCanRaiseSos,
  dispatchCallUrl,
  extensionStepAmount,
  formatMoney,
  isTeamMission,
  isUnfinishedBooking,
  metersBetween,
  rebookHref,
  sosPositionToSend,
  teamProgress,
  timeAmount,
  type AgentSighting,
  type ExtensionOffer,
  type TimeAmount,
  type SosPoint,
} from "@protego/domain";
import { Banner, Button, Card, Disclaimer112, HoldPressable, Map, RowLine, StatusPill, tokens, ui, type MissionDisplayStatus } from "@protego/ui";
import { formatQuoteLineLabel, type QuoteLineExtras } from "../../../lib/quote-lines";
import { supabase } from "../../../lib/supabase";
import { mapLabels } from "../../../lib/maps";
import { useAuth } from "../../../lib/auth-context";
import { cancelMissionPayment, readExtensionOffer } from "../../../lib/payments";
import { useMissionRoute } from "../../../lib/use-mission-route";
import { bookingStyles as s } from "../../../lib/booking-styles";
import { formatTime } from "../../../lib/format";
import { MissionProblem, MissionRating } from "../../../lib/mission-feedback";
import { getCurrentDevicePosition } from "../../../lib/gps-location";
import { PUBLIC_WEB_URL } from "../../../lib/public-web";
import { OverageButton } from "../../../lib/overage-button";
import { ContinueRideButton } from "../../../lib/continue-ride-button";
import { AssignedAgentCard, useMissionAgents, useTeamAcceptedCount } from "../../../lib/mission-agents";
import { MissionChat, type MissionChatMessage } from "../../../lib/mission-chat";
import { MissionWaitSteps } from "../../../lib/mission-wait-steps";

interface MissionInfo {
  status: string;
  pickup_address: string | null;
  /** The exact pickup point confirmed on the map; null for a booking made without it. */
  pickup_lat: number | null;
  pickup_lng: number | null;
  destination_address: string | null;
  mobility: string;
  city: string;
  wait_at_destination_minutes: number | null;
  started_at: string | null;
  duration_hours: number | null;
  scheduled_at: string | null;
  service_id: string;
  /** More than one: the mission waits until that many agents have accepted. */
  agent_count: number;
  /** Set when a dispatcher closed the mission: whose doing it was, and what the client owes for it. */
  close_cause: string | null;
  close_fee: number | null;
  /** Round trip: the way back was booked; when the agent set off back, if they have. */
  round_trip_requested: boolean;
  /** Where the way back ends, when that is not the pickup place. */
  return_address: string | null;
  return_started_at: string | null;
  service_key: string | null;
}

/** An extension is sold in the service's own step: 30 minutes for an Escort, an hour for Hourly. */
// The services sold by time, which can be extended. The sizes on offer
// and what each costs are the server's to say (mission_extension_offer()).
const EXTENDABLE_SERVICES = new Set(["escort", "hourly"]);
// The extend button with no offer on it yet: asked again this often.
const EXTENSION_OFFER_RETRY_MS = 5000;
interface ReceiptLine extends QuoteLineExtras {
  label: string;
  amount: number;
}

type ChatMessage = MissionChatMessage;

// How many of the other side's messages the client has already seen, per
// mission, for as long as the app stays open: coming back to a mission
// does not announce again what was read a minute ago.
const seenByMission: Record<string, number> = {};

const SOS_HOLD_MS = 3000;
// After the hold, the alert waits at most this long for the phone's own
// position (asked for when the hold began) before it goes without one.
const SOS_POSITION_WAIT_MS = 1000;
// What the screen knows about the position that went with an SOS: the
// client's own, the agent's (during protection, when the client's could
// not be read), none, or just that there was one (an alert found again
// after the screen was reopened).
type SosLocation = "own" | "agent" | "none" | "some";

// While a mission is in one of these states it can change without the
// client doing anything, so the screen refreshes itself.
const LIVE_STATUSES = ["review", "confirmed", "assigned", "enroute", "arrived", "active"];
const LIVE_REFRESH_MS = 6000;
// A mission that is over. There is no agent left to verify, call or
// write to, so the code, the call and share buttons and the chat box
// are not shown (they stayed on screen after a mission was closed or
// ended; seen in the live test of 2026-12-05).
const OVER_STATUSES = ["done", "cancelled_client", "cancelled_agent", "cancelled_dispatcher", "no_agent_available"];

// What the status over the map says, in a few words: it has to fit
// beside the map's own button. What goes with it (the code to check,
// what the agent is doing) is said right under the map.
const STATUS_TEXT_KEY: Record<string, string> = {
  draft: "tracking.unfinished",
  quoted: "tracking.unfinished",
  review: "review.pill",
  confirmed: "tracking.confirmed",
  assigned: "agentAssigned.title",
  enroute: "tracking.enrouteNoEta",
  arrived: "tracking.tlArrived",
  active: "tracking.tlActive",
  done: "tracking.done",
  cancelled_client: "tracking.cancelled",
  cancelled_dispatcher: "tracking.cancelled",
};

// The colour of the status: gold until protection starts, as in the
// design; a booking that was never finished gets the neutral one.
const STATUS_TONE: Record<string, MissionDisplayStatus> = {
  review: "review",
  confirmed: "confirmed",
  assigned: "confirmed",
  enroute: "enroute",
  arrived: "arrived",
  active: "active",
  done: "done",
};

/**
 * Client's live mission screen (design `tracking.*`/`chat.*`/`sos.*`) —
 * one screen from the moment the card is held until the end (audit of
 * 2026-12-11, proposals H1–H3, J1, J2, J4): the map on top with the
 * status over it, what is happening while an agent is being found, who
 * is coming and the mission code, the conversation and the share link
 * one tap away. The booking leads straight here once the payment went
 * through. Pass B (2026-08-07): now uses the real Map slot component
 * (design/HANDOFF.md §6) — pickup/destination pins + route line
 * (geocoded/computed once from the mission's stored addresses, since
 * missions only persist text addresses, not coordinates) plus the
 * agent's live position from mission_latest_location.
 */
export default function ClientMissionScreen() {
  const { t, i18n } = useTranslation();
  const router = useRouter();
  const { session } = useAuth();
  const { missionId } = useLocalSearchParams<{ missionId: string }>();

  // P0 fix (2026-08-07, founder QA): `mission` used to double as both
  // "still loading" and "load failed" (both falsy), so any query error
  // or empty result left this screen on the spinner forever, with
  // nothing telling the client (or us) that anything had gone wrong.
  // `undefined` = never loaded yet, `null` = a load was attempted and
  // failed/found nothing — only the former shows the spinner now.
  const [mission, setMission] = useState<MissionInfo | null | undefined>(undefined);
  // The mission's code, read from where only its client can read it,
  // kept with the mission it belongs to: a code is never shown on the
  // screen of another mission.
  const [codeOfMission, setCodeOfMission] = useState<{ missionId: string; code: string } | null>(null);
  const missionCode = codeOfMission && codeOfMission.missionId === missionId ? codeOfMission.code : null;
  const [loadError, setLoadError] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<{ lines: ReceiptLine[]; total: number; isNight: boolean } | null>(null);
  // What the bank confirmed as taken from the card, once the mission is
  // over (K4). Null until the confirmation has reached the server.
  const [charged, setCharged] = useState<number | null>(null);
  // "Reia rezervarea" is giving up the unfinished one first.
  const [resumeBusy, setResumeBusy] = useState(false);
  const [cancelBusy, setCancelBusy] = useState(false);
  // The cancellation terms (closed decision 22) for this service and
  // city, from pricing_config: said next to the cancel button.
  const [reserveHours, setReserveHours] = useState<number | null>(null);
  const [cancelTerms, setCancelTerms] = useState<{ freeMinutes: number; feePct: number; feeMinimum: number } | null>(
    null
  );
  const [position, setPosition] = useState<{ lat: number; lng: number; recorded_at: string } | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [messageBody, setMessageBody] = useState("");
  const [shareUrl, setShareUrl] = useState<string | null>(null);
  const [sosEventId, setSosEventId] = useState<string | null>(null);
  const [sosLocation, setSosLocation] = useState<SosLocation>("none");
  // The alert this screen already knows about (sent from here, or seen
  // at an earlier refresh).
  const knownSosEvent = useRef<string | null>(null);
  // Asked of the phone when the SOS hold begins, so that it is usually
  // there by the time the hold ends.
  const ownPosition = useRef<Promise<SosPoint | null> | null>(null);
  // While an agent is being found: has an offer gone out? null = the
  // server could not be asked.
  const [offerSent, setOfferSent] = useState<boolean | null>(null);
  // The number the call button dials; none means no button.
  const [dispatchPhone, setDispatchPhone] = useState<string | null>(null);
  const [holdProgress, setHoldProgress] = useState(0);
  // For the question "do you extend?": the time the extensions paid
  // for have added, and the clock as of the last refresh (every few
  // seconds while live).
  const [paidExtensionHours, setPaidExtensionHours] = useState(0);
  const [nowMs, setNowMs] = useState(() => Date.now());
  // What the buttons offer (the sizes and their prices, all the
  // server's), shown on them before the client taps, and the moment an
  // extension was
  // last paid for (the bank's confirmation reaches the server a few
  // seconds after the card form closes; until then the screen says the
  // payment was received).
  const [extensionOffer, setExtensionOffer] = useState<ExtensionOffer | null>(null);
  const [offerRetry, setOfferRetry] = useState(0);
  const [extensionPaid, setExtensionPaid] = useState<{ atMs: number; hoursBefore: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const insets = useSafeAreaInsets();
  // The conversation is a screen of its own, opened from "Mesaj". The
  // count is how many of the other side's messages the client has seen:
  // newer ones are announced on the button.
  const [chatOpen, setChatOpen] = useState(false);
  const [seenMessages, setSeenMessages] = useState(() => seenByMission[missionId ?? ""] ?? 0);
  const markMessagesSeen = (count: number) => {
    if (missionId) seenByMission[missionId] = count;
    setSeenMessages(count);
  };
  // What "Partajează" and the conversation are, behind an "i".
  const [infoOpen, setInfoOpen] = useState(false);
  // "Anulează gratuit" asks once more before it cancels.
  const [confirmingCancel, setConfirmingCancel] = useState(false);
  // Where the agent was when this screen first saw them on the way: the
  // time of arrival is worked out from how fast they have come closer
  // since.
  const [firstSighting, setFirstSighting] = useState<AgentSighting | null>(null);
  const holdInterval = useRef<ReturnType<typeof setInterval> | null>(null);
  const holdStart = useRef<number>(0);

  // `quiet` is the background refresh: it never clears the screen. A
  // refresh that fails keeps what is shown and the next one tries again.
  const load = useCallback(async (options?: { quiet?: boolean }) => {
    const quiet = options?.quiet === true;
    if (!missionId || !session) return;
    if (!quiet) setLoadError(null);

    // P0 fix: a genuinely hung fetch (bad network, dropped connection)
    // could otherwise leave this screen spinning with no way out at
    // all — same defensive-timeout pattern already used in
    // auth-context.tsx's getSession() call.
    const missionQuery = supabase
      .from("missions")
      .select("status, pickup_address, pickup_lat, pickup_lng, destination_address, mobility, city, wait_at_destination_minutes, started_at, duration_hours, scheduled_at, service_id, agent_count, close_cause, close_fee, round_trip_requested, return_address, return_started_at, services(key)")
      .eq("id", missionId)
      .single();
    const timeout = new Promise<{ data: null; error: { message: string } }>((resolve) =>
      setTimeout(() => resolve({ data: null, error: { message: "timeout" } }), 10000)
    );
    // The code is kept apart from the mission, where only its client
    // and the dispatcher can read it (the agent is given two digits and
    // learns the other two from the client, 2026-12-23). It is asked
    // for on its own and shown when it comes: the mission never waits
    // for it. (Waiting for both let an answer that came late hold the
    // whole screen back, a cancelled booking still showing "Reia
    // rezervarea".)
    void supabase
      .from("mission_codes")
      .select("code")
      .eq("mission_id", missionId)
      .maybeSingle()
      .then(({ data, error: codeError }) => {
        // An answer that did not come leaves what is on screen; an
        // answer with no code takes the card away.
        if (codeError) return;
        setCodeOfMission(data?.code ? { missionId, code: data.code } : null);
      });
    const { data: m, error: missionError } = await Promise.race([missionQuery, timeout]);

    if (missionError || !m) {
      if (quiet) return;
      if (__DEV__) console.error("mission load failed:", missionId, missionError);
      setMission(null);
      setLoadError(missionError?.message ?? "Misiunea nu a fost găsită.");
      return;
    }
    setMission({
      ...m,
      service_key: (m as unknown as { services: { key: string } | null }).services?.key ?? null,
    });

    setNowMs(Date.now());
    if (m.status === "active") {
      // Counted by the server from the card holds of the mission, the
      // same way the agent's brief and the final charge count them. In
      // hours: extensions come in more than one size.
      const { data: extensionHours } = await supabase.rpc("mission_paid_extension_hours", {
        p_mission_id: missionId,
      });
      const hours = Number(extensionHours);
      if (Number.isFinite(hours) && hours >= 0) setPaidExtensionHours(hours);
    }

    if (["enroute", "arrived", "active"].includes(m.status)) {
      const { data: loc } = await supabase
        .from("mission_latest_location")
        .select("lat, lng, recorded_at")
        .eq("mission_id", missionId)
        .maybeSingle();
      setPosition(
        loc && loc.lat !== null && loc.lng !== null && loc.recorded_at !== null
          ? { lat: loc.lat, lng: loc.lng, recorded_at: loc.recorded_at }
          : null
      );
    } else {
      setPosition(null);
    }

    const { data: chat } = await supabase
      .from("mission_chat_messages")
      .select("id, sender_id, body, created_at")
      .eq("mission_id", missionId)
      .order("created_at", { ascending: true });
    setMessages(chat ?? []);

    if (m.status === "confirmed") {
      const { data: sent, error: sentError } = await supabase.rpc("client_mission_offer_sent", {
        p_mission_id: missionId,
      });
      setOfferSent(sentError || typeof sent !== "boolean" ? null : sent);
    } else {
      setOfferSent(null);
    }

    const { data: openSos } = await supabase
      .from("shield_events")
      .select("id, lat")
      .eq("mission_id", missionId)
      .eq("triggered_by", session.user.id)
      .in("status", ["open", "acknowledged"])
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    // An alert this screen has just sent keeps what it knows about the
    // position; one found again (the screen was reopened) says only
    // whether a position went with it.
    const foundSos = openSos?.id ?? null;
    if (foundSos && foundSos !== knownSosEvent.current) {
      setSosLocation(openSos?.lat === null ? "none" : "some");
    }
    knownSosEvent.current = foundSos;
    setSosEventId(foundSos);

    if (m?.status === "done") {
      const { data: finalQuote } = await supabase
        .from("quotes")
        .select("breakdown, total_estimate, is_night")
        .eq("mission_id", missionId)
        .eq("kind", "final")
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (finalQuote) {
        setReceipt({
          lines: (finalQuote.breakdown as unknown as ReceiptLine[]) ?? [],
          total: finalQuote.total_estimate,
          isNight: finalQuote.is_night,
        });
      }
      const { data: paymentRows } = await supabase
        .from("payments")
        .select("stripe_payment_intent_id, type, status, amount")
        .eq("mission_id", missionId);
      setCharged(chargedTotal(paymentRows ?? []));
    }
  }, [missionId, session]);

  const missionServiceId = mission?.service_id ?? null;
  const missionCity = mission?.city ?? null;
  useEffect(() => {
    if (!missionServiceId || !missionCity) return;
    let cancelled = false;
    supabase
      .from("pricing_config")
      .select("free_cancel_minutes, cancellation_fee_pct, cancellation_fee_minimum, hold_extra_hours")
      .eq("service_id", missionServiceId)
      .eq("city", missionCity)
      .single()
      .then(({ data }) => {
        if (cancelled || !data) return;
        // The interval held in reserve on the card: how long past the
        // booked end the started intervals can still be charged.
        const reserve = Number(data.hold_extra_hours);
        setReserveHours(Number.isFinite(reserve) ? reserve : null);
        setCancelTerms({
          freeMinutes: Number(data.free_cancel_minutes),
          feePct: Number(data.cancellation_fee_pct),
          feeMinimum: Number(data.cancellation_fee_minimum),
        });
      });
    return () => {
      cancelled = true;
    };
  }, [missionServiceId, missionCity]);

  // The dispatch number for this city, read once (dispatch_settings).
  useEffect(() => {
    if (!missionCity) return;
    let cancelled = false;
    supabase
      .from("dispatch_settings")
      .select("client_call_phone")
      .eq("city", missionCity)
      .maybeSingle()
      .then(({ data }) => {
        if (!cancelled) setDispatchPhone(data?.client_call_phone ?? null);
      });
    return () => {
      cancelled = true;
    };
  }, [missionCity]);

  useEffect(() => {
    // Simple fetch-on-mount/dependency-change pattern; no data-fetching
    // library wired yet — same accepted exception as elsewhere in this app.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load])
  );

  // This screen is the client's window onto a live mission, so it keeps
  // itself current — status, agent position, chat — for as long as the
  // mission can still change and the screen is in front. Before this it
  // only loaded on arrival: the client could be looking at "agent on
  // the way" while protection was already active (found at the first
  // end-to-end booking, 2026-12-04).
  const liveStatus = mission?.status;
  useFocusEffect(
    useCallback(() => {
      if (!liveStatus || !LIVE_STATUSES.includes(liveStatus)) return;
      const interval = setInterval(() => {
        void load({ quiet: true });
      }, LIVE_REFRESH_MS);
      return () => clearInterval(interval);
    }, [load, liveStatus])
  );

  // What the buttons offer is read from the server (never worked out
  // here), once the mission is active and again after each paid
  // extension, since the next one is priced from the time bought so
  // far. An answer that does not come is asked for again: without it
  // there is no button to extend with.
  const liveServiceKey = mission?.service_key ?? null;
  useEffect(() => {
    if (!missionId || liveStatus !== "active" || !liveServiceKey || !EXTENDABLE_SERVICES.has(liveServiceKey)) return;
    let stale = false;
    let retry: ReturnType<typeof setTimeout> | undefined;
    void readExtensionOffer(missionId).then((offer) => {
      if (stale) return;
      if (offer) {
        setExtensionOffer(offer);
      } else {
        retry = setTimeout(() => setOfferRetry((n) => n + 1), EXTENSION_OFFER_RETRY_MS);
      }
    });
    return () => {
      stale = true;
      if (retry) clearTimeout(retry);
    };
  }, [missionId, liveStatus, liveServiceKey, paidExtensionHours, offerRetry]);

  // Who is coming: the agent who accepted, read again with each
  // refresh until the client has met them (lib/mission-agents.tsx).
  const agents = useMissionAgents(missionId, liveStatus, nowMs);
  // A team that is still filling: how many of the agents asked for have accepted.
  const teamFilling = liveStatus === "confirmed" && isTeamMission(mission?.agent_count);
  const teamAccepted = useTeamAcceptedCount(missionId, teamFilling, nowMs);

  // The pins and the route for the map, asked for once per pair of
  // addresses (lib/use-mission-route.ts).
  const routeInfo = useMissionRoute(
    mission?.pickup_address,
    mission?.destination_address,
    typeof mission?.pickup_lat === "number" && typeof mission.pickup_lng === "number"
      ? { lat: mission.pickup_lat, lng: mission.pickup_lng }
      : null
  );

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

  /** One link per visit to this screen: a second tap shares the same one. */
  async function createShareLink() {
    if (!missionId || !session) return;
    let url = shareUrl;
    if (!url) {
      const { data, error: linkError } = await supabase
        .from("mission_share_links")
        .insert({ mission_id: missionId, created_by: session.user.id })
        .select("token")
        .single();
      if (linkError || !data) return;
      url = `${PUBLIC_WEB_URL}/mission-share/${data.token}`;
      setShareUrl(url);
    }
    try {
      // The phone's own share sheet (messages, WhatsApp, e-mail).
      await Share.share({ message: t("tracking.shareMessage", { url }) });
    } catch {
      // No share sheet here (some browsers), or the client closed it:
      // the link stays on screen, selectable.
    }
  }

  /** An ordinary call to dispatch, from the client's own phone. */
  async function callDispatch() {
    const url = dispatchCallUrl(dispatchPhone);
    if (!url || !missionId || !session) return;
    // Noted on the mission, so dispatch knows the call belongs to it.
    void supabase
      .from("call_intents")
      .insert({ mission_id: missionId, initiated_by: session.user.id, purpose: "mission_call" })
      .then(() => undefined);
    try {
      await Linking.openURL(url);
    } catch {
      // A device that cannot place calls: the number is said instead.
      setError(t("tracking.callFailed", { phone: dispatchPhone }));
    }
  }

  function startSosHold() {
    holdStart.current = Date.now();
    setHoldProgress(0);
    // Where the client is, asked for now so it is there when the hold
    // ends. Only if location is already allowed: a permission question
    // popping up under the finger would break the hold.
    ownPosition.current = getCurrentDevicePosition({ fresh: true, quiet: true }).then(
      (result) => (result.status === "ok" ? { lat: result.lat, lng: result.lng } : null),
      () => null
    );
    holdInterval.current = setInterval(() => {
      const elapsed = Date.now() - holdStart.current;
      setHoldProgress(Math.min(1, elapsed / SOS_HOLD_MS));
      if (elapsed >= SOS_HOLD_MS) {
        cancelSosHold();
        void triggerSos();
      }
    }, 100);
  }

  function cancelSosHold() {
    if (holdInterval.current) {
      clearInterval(holdInterval.current);
      holdInterval.current = null;
    }
    setHoldProgress(0);
  }

  async function triggerSos() {
    if (!missionId || !mission) return;
    // The alert does not wait long for a position: a second at most.
    const own = await Promise.race([
      ownPosition.current ?? Promise.resolve(null),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), SOS_POSITION_WAIT_MS)),
    ]);
    const where = sosPositionToSend({
      status: mission.status,
      own,
      agent: position ? { lat: position.lat, lng: position.lng } : null,
    });
    const { data, error: sosError } = await supabase.rpc("trigger_sos", {
      p_mission_id: missionId,
      p_lat: where?.lat ?? undefined,
      p_lng: where?.lng ?? undefined,
    });
    if (sosError) {
      setError(sosError.message);
      return;
    }
    knownSosEvent.current = data;
    setSosLocation(where?.source ?? "none");
    setSosEventId(data);
  }

  async function cancelFalseAlarm() {
    if (!sosEventId) return;
    await supabase.rpc("cancel_sos", { p_event_id: sosEventId });
    setSosEventId(null);
  }

  /** business-rules.md §3 / v2.3 §22 — the fee (if any) is computed
   * server-side by cancel_mission_by_client(); this only reports it. */
  async function cancelMission() {
    if (!missionId) return;
    setConfirmingCancel(false);
    setCancelBusy(true);
    setError(null);
    try {
      const result = await cancelMissionPayment(missionId);
      setError(
        result.fee > 0
          ? t("quote.cancelFeeCharged", { amount: result.fee })
          : mission && isUnfinishedBooking(mission.status)
            ? t("booking.abandonedTitle")
            : t("quote.cancelReleased")
      );
      await load();
    } catch (cancelError) {
      setError(cancelError instanceof Error ? cancelError.message : "eroare la anulare");
    }
    setCancelBusy(false);
  }

  // "Reia rezervarea": the unfinished booking is given up (free: nothing
  // was confirmed) and the booking opens again with its places. If the
  // old one cannot be cancelled the new booking still opens; the old one
  // stays where it was, unfinished.
  async function resumeBooking() {
    if (!missionId || !mission) return;
    const href = rebookHref({ id: missionId, service_key: mission.service_key });
    if (!href) return;
    setResumeBusy(true);
    try {
      await cancelMissionPayment(missionId);
    } catch {
      // Opened all the same.
    }
    setResumeBusy(false);
    router.replace(href as never);
  }

  if (mission === undefined) {
    return (
      <View style={s.container}>
        <ActivityIndicator color={tokens.color.base.gold} />
      </View>
    );
  }

  if (mission === null) {
    return (
      <View style={s.container}>
        <ScrollView contentContainerStyle={s.scroll}>
          <Text style={s.title}>{t("tracking.loadErrorTitle")}</Text>
          <Text style={s.intro}>{loadError ?? t("tracking.loadErrorBody")}</Text>
          <Button label={t("tracking.retry")} onPress={() => void load()} />
          <Button label={t("common.back")} variant="ghost" onPress={() => router.replace("/")} />
        </ScrollView>
      </View>
    );
  }

  if (sosEventId) {
    return (
      <View style={s.container}>
        <ScrollView contentContainerStyle={s.scroll}>
          {/* Only what is true is said here: the alert went to
              dispatch, and which position went with it. Nothing about
              a call back or about anyone else being told. */}
          <Text style={[s.title, { color: tokens.color.base.danger }]}>{t("sos.missionTitle")}</Text>
          <Text style={s.intro}>{t("sos.missionBody")}</Text>
          <Text style={s.note}>
            {t(
              sosLocation === "own"
                ? "sos.ownLocationSent"
                : sosLocation === "agent"
                  ? "sos.agentLocationSent"
                  : sosLocation === "some"
                    ? "sos.someLocationSent"
                    : "sos.locationNotSent"
            )}
          </Text>
          <Disclaimer112 text={t("legal.not112")} />
          <Button label={t("sos.call112")} onPress={() => void Linking.openURL("tel:112").catch(() => undefined)} />
          <Button variant="ghost" label={t("sos.cancelFalse")} onPress={cancelFalseAlarm} />
        </ScrollView>
      </View>
    );
  }

  // Five minutes before the booked time ends the client is asked whether
  // to extend; past the end, the screen says what is charged (C18).
  const extendable = mission.service_key !== null && EXTENDABLE_SERVICES.has(mission.service_key);
  const timeStatus =
    mission.status === "active" && extendable && mission.started_at && mission.duration_hours
      ? bookedTimeStatus({
          startedAt: new Date(mission.started_at),
          bookedHours: Number(mission.duration_hours),
          paidExtensionHours,
          now: new Date(nowMs),
        })
      : null;
  // Past the booked end: inside the reserve held on the card, or past
  // that too. The second is a different thing to read: nothing more is
  // paid for, and the dispatcher has been called (2026-12-24).
  const paidTime = timeStatus ? paidTimeStage(timeStatus, reserveHours) : null;
  // In the unit the client booked in: minutes for an Escort up to two
  // hours, hours past that and for Hourly.
  const formatTimeAmount = (amount: TimeAmount): string =>
    amount.unit === "mixed"
      ? t("quote.hoursAndMinutes", {
          hours: t("quote.hourCount", { count: amount.hours }),
          minutes: t("quote.minuteCount", { count: amount.minutes }),
        })
      : t(amount.unit === "minutes" ? "quote.minuteCount" : "quote.hourCount", { count: amount.count });
  const formatBooked = (hours: number) => formatTimeAmount(timeAmount(hours, mission.service_key === "escort"));
  // "15", "12,5": a percentage as it is said, with no trailing zeros.
  const formatPercent = (pct: number) => String(Math.round(pct * 100) / 100).replace(".", ",");
  // A button says its step and its price, both as the server gave them.
  const extendLabelFor = (step: { hours: number; total: number }) =>
    t("tracking.extendWithPrice", {
      label: t("tracking.extendBy", { duration: formatTimeAmount(extensionStepAmount(step.hours)) }),
      amount: formatMoney(step.total),
    });
  const payLabelFor = (total: number) => t("pay.holdCta", { amount: formatMoney(total) });
  const onExtensionPaid = () => {
    setExtensionPaid({ atMs: Date.now(), hoursBefore: paidExtensionHours });
    void load({ quiet: true });
  };
  // Shown from the moment the card form closes until the server counts
  // the extension, for a minute at most.
  const extensionPending =
    extensionPaid !== null && paidExtensionHours <= extensionPaid.hoursBefore && nowMs - extensionPaid.atMs < 60000;
  // The buttons, one for each size on offer, with what they hold on the
  // card said under them. Shown in one of two places (next to the
  // question near the end of the booked time, or lower on the screen
  // before that). With no offer yet there is nothing to put on a button.
  const extendControl =
    extensionOffer ? (
      <>
        {extensionOffer.steps.map((step) => (
          <OverageButton
            key={step.hours}
            missionId={missionId}
            hours={step.hours}
            label={extendLabelFor(step)}
            payLabelFor={payLabelFor}
            onError={setError}
            onPaid={onExtensionPaid}
          />
        ))}
        {extensionOffer.surchargePct > 0 ? (
          <Text style={s.note}>
            {t("tracking.extendSurcharge", { pct: formatPercent(extensionOffer.surchargePct) })}
          </Text>
        ) : null}
        <Text style={s.note}>{t("tracking.extendNote")}</Text>
      </>
    ) : (
      <Text style={s.note}>{t("tracking.extendOfferWaiting")}</Text>
    );

  const ownId = session?.user.id;
  const othersMessages = messages.filter((message) => message.sender_id !== ownId).length;
  const unread = Math.max(0, othersMessages - seenMessages);

  if (chatOpen) {
    return (
      <MissionChat
        messages={messages}
        ownId={ownId}
        draft={messageBody}
        onDraftChange={setMessageBody}
        onSend={sendMessage}
        onBack={() => {
          markMessagesSeen(othersMessages);
          setChatOpen(false);
        }}
      />
    );
  }

  const over = OVER_STATUSES.includes(mission.status);
  // Started and left before the card step: no agent, no code, nothing
  // to write to or share. The screen says so and offers the two ways on.
  const unfinished = isUnfinishedBooking(mission.status);
  const againHref = rebookHref({ id: missionId ?? "", service_key: mission.service_key });
  const waiting = mission.status === "confirmed" || mission.status === "assigned";
  const callUrl = dispatchCallUrl(dispatchPhone);
  // How far the agent is, while on the way: from the two positions the
  // screen already has, nothing asked of a map service.
  const pickupPoint = routeInfo?.origin ?? null;
  const distance =
    mission.status === "enroute" && position && pickupPoint ? agentDistance(position, pickupPoint) : null;
  // In how many minutes they arrive, from their own pace so far. Kept
  // from one refresh to the next while they are on the way; forgotten
  // once they are not.
  const sighting: AgentSighting | null =
    mission.status === "enroute" && position && pickupPoint
      ? { meters: metersBetween(position, pickupPoint), atMs: new Date(position.recorded_at).getTime() }
      : null;
  if (sighting && !firstSighting) setFirstSighting(sighting);
  if (firstSighting && mission.status !== "enroute") setFirstSighting(null);
  const minutesToArrival =
    sighting && firstSighting
      ? arrivalMinutes({
          first: firstSighting,
          latest: sighting,
          // With the PROTEGO vehicle the agent drives; otherwise how
          // they come is not known, and nothing is assumed.
          travel: mission.mobility === "protego_vehicle" ? "car" : "unknown",
          nowMs,
        })
      : null;
  const distanceText = distance
    ? distance.unit === "km"
      ? t("tracking.distanceKm", { km: distance.value.toLocaleString(i18n.language) })
      : distance.unit === "m"
        ? t("tracking.distanceM", { m: distance.value })
        : t("tracking.distanceSteps")
    : null;
  const statusText = t(STATUS_TEXT_KEY[mission.status] ?? "tracking.unfinished");

  return (
    <View style={s.container}>
      <ScrollView contentContainerStyle={[s.scroll, { paddingTop: insets.top + tokens.spacing[3] }]}>
        {/* The map on top, the status over it (J1). A mission that was
            called off has nothing left to show on a map. */}
        {over && mission.status !== "done" ? (
          <Text style={s.title}>{statusText}</Text>
        ) : (
          <View>
            {routeInfo?.origin || position ? (
              <Map
                height={300}
                labels={mapLabels(t)}
                markers={[
                  // Each mark says what it is, in a word under it: the
                  // client's places are white, the agent is gold, so the
                  // client can watch the agent come (founder, 2026-12-23).
                  ...(routeInfo?.origin
                    ? [
                        {
                          id: "origin",
                          kind: "origin" as const,
                          lat: routeInfo.origin.lat,
                          lng: routeInfo.origin.lng,
                          label: t(mission.service_key === "protect_ride" ? "tracking.mapPickup" : "tracking.mapMeeting"),
                          caption: t(mission.service_key === "protect_ride" ? "tracking.mapPickup" : "tracking.mapMeeting"),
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
                          label: t("tracking.mapDestination"),
                          caption: t("tracking.mapDestination"),
                        },
                      ]
                    : []),
                  ...(position
                    ? [
                        {
                          id: "agent",
                          kind: "agent" as const,
                          lat: position.lat,
                          lng: position.lng,
                          // A car when the agent comes with the PROTEGO
                          // vehicle, a person otherwise.
                          icon: mission.mobility === "protego_vehicle" ? ("car" as const) : ("person" as const),
                          label: t("tracking.agentOnMap"),
                          caption: t("tracking.agentOnMap"),
                        },
                      ]
                    : []),
                ]}
                encodedPolyline={routeInfo?.polyline ?? null}
              />
            ) : (
              <View style={local.mapPending}>
                <Text style={s.note}>{t("tracking.positionPending")}</Text>
              </View>
            )}
            <View style={local.statusOver} pointerEvents="none">
              <StatusPill status={STATUS_TONE[mission.status] ?? "done"} label={statusText} />
            </View>
          </View>
        )}

        {/* While the agent is on the way: how far, in about how many
            minutes they arrive, and when the position was last heard
            of. The time is an estimate and is worded as one. */}
        {mission.status === "enroute" && (distanceText || position) ? (
          <View style={local.liveLine}>
            {distanceText ? <Text style={local.distance}>{distanceText}</Text> : null}
            {minutesToArrival !== null ? (
              <Text style={local.arrival}>{t("tracking.arrivalIn", { count: minutesToArrival })}</Text>
            ) : null}
            {position ? (
              <Text style={s.note}>
                {t("tracking.positionAt", { time: formatTime(position.recorded_at, { seconds: true }) })}
              </Text>
            ) : null}
          </View>
        ) : position && mission.status !== "done" ? (
          <Text style={s.note}>
            {t("tracking.positionAt", { time: formatTime(position.recorded_at, { seconds: true }) })}
          </Text>
        ) : null}

        {/* What is booked, against the clock: the same card the agent
            sees. After a paid extension it shows the new end, which is
            how the client knows the extension went through. */}
        {timeStatus ? (
          <Card style={{ gap: tokens.spacing[1] }}>
            <Text style={s.label}>{t("tracking.bookedTime")}</Text>
            <Text style={s.cardTitle}>
              {t("tracking.bookedUntil", {
                duration: formatBooked(Number(mission.duration_hours ?? 0) + paidExtensionHours),
                time: formatTime(timeStatus.endsAt),
              })}
            </Text>
            {paidExtensionHours > 0 ? (
              <Text style={s.cardDesc}>
                {t("tracking.extended", { duration: formatTimeAmount(extensionStepAmount(paidExtensionHours)) })}
              </Text>
            ) : null}
            {extensionPending ? <Text style={s.cardDesc}>{t("tracking.extensionPending")}</Text> : null}
          </Card>
        ) : null}

        {/* The question about extending goes high on the screen, where it
            is seen without scrolling, with its own button. The same
            button stays in its usual place further down. */}
        {timeStatus && timeStatus.phase !== "running" ? (
          <>
            {timeStatus.phase === "ending" ? (
              <Banner tone="info" title={t("tracking.endingSoonTitle")}>
                {t("tracking.endingSoon", { minutes: t("quote.minuteCount", { count: timeStatus.minutesLeft }) })}
              </Banner>
            ) : paidTime?.stage === "past_reserve" ? (
              <Banner tone="warn" title={t("tracking.reserveOverTitle")}>
                {t("tracking.reserveOver")}
              </Banner>
            ) : (
              <Banner tone="warn" title={t("tracking.timeOverTitle")}>
                {paidTime?.stage === "in_reserve" && paidTime.reserveMinutesLeft !== null
                  ? `${t("tracking.timeOver")} ${t("tracking.reserveLeft", {
                      minutes: t("quote.minuteCount", { count: paidTime.reserveMinutesLeft }),
                    })}`
                  : t("tracking.timeOver")}
              </Banner>
            )}
            {extendControl}
          </>
        ) : null}

        {/* Between payment and departure: what is happening, in three
            steps, with no time promised (H3). */}
        {waiting ? (
          <Card style={{ gap: tokens.spacing[3] }}>
            <MissionWaitSteps status={mission.status} offerSent={offerSent} />
            {teamFilling && teamAccepted !== null ? (
              <Text style={s.cardDesc}>
                {t("tracking.teamProgress", {
                  accepted: teamProgress(mission.agent_count, teamAccepted).accepted,
                  needed: teamProgress(mission.agent_count, teamAccepted).needed,
                })}
              </Text>
            ) : null}
            <Text style={s.cardDesc}>
              {t(mission.status === "assigned" ? "tracking.stepsAssignedNote" : "tracking.stepsWaitingNote")}
            </Text>
          </Card>
        ) : null}

        {/* Who is coming, from the moment an agent accepts. */}
        <AssignedAgentCard agents={agents} status={mission.status} />

        {/* The mission code, next to who is coming (J1): what the client
            asks the agent for at the door. */}
        {!over && !unfinished && missionCode ? (
          <Card style={local.codeCard}>
            <View style={local.codeText}>
              <Text style={local.codeLabel}>{t("tracking.codeLabel")}</Text>
              {mission.status === "arrived" ? (
                <Text style={s.cardDesc}>{t("tracking.codeAskNow")}</Text>
              ) : agentStillToMeet(mission.status) || mission.status === "confirmed" ? (
                <Text style={s.cardDesc}>{t("tracking.codeAsk")}</Text>
              ) : null}
            </View>
            {/* Shown as its two halves: the agent says the first, the
                client says the second (2026-12-23). */}
            <Text style={local.code} accessibilityLabel={`${t("tracking.codeLabel")}: ${missionCode}`}>
              {missionCode.slice(0, 2)}
              <Text style={local.codeGap}> · </Text>
              {missionCode.slice(2)}
            </Text>
          </Card>
        ) : null}

        {/* Round trip, while protection is active: where the mission stands. */}
        {mission.status === "active" && mission.round_trip_requested ? (
          <Text style={s.note}>
            {mission.return_started_at
              ? t("tracking.roundTripReturning", {
                  time: new Date(mission.return_started_at).toLocaleTimeString(i18n.language, {
                    hour: "2-digit",
                    minute: "2-digit",
                  }),
                })
              : mission.return_address
                ? t("tracking.roundTripWaitingElsewhere", { address: mission.return_address })
                : t("tracking.roundTripWaiting")}
          </Text>
        ) : null}

        {/* Closed by a dispatcher. The client is told plainly what it
            cost: nothing when the cause was ours, the late-cancellation
            fee when they gave up or were not there (missions.close_fee,
            written by the server). */}
        {mission.status === "cancelled_dispatcher" ? (
          <>
            <Banner tone="info" title={t("tracking.closedByDispatchTitle")}>
              {mission.close_cause === "client"
                ? Number(mission.close_fee ?? 0) > 0
                  ? t("tracking.closedByDispatchFee", { amount: formatMoney(Number(mission.close_fee)) })
                  : t("tracking.closedByDispatchClientFree")
                : t("tracking.closedByDispatch")}
            </Banner>
            <Button label={t("tracking.backHome")} variant="ghost" onPress={() => router.replace("/")} />
          </>
        ) : null}

        {/* The actions, equal, on one row (J2); what they are sits
            behind the "i". "Sună" is an ordinary call to dispatch and
            is there only when dispatch has a number to call: a button
            that only looked like a call was worse than none. */}
        {over || unfinished ? null : (
          <>
            <View style={local.actions}>
              {callUrl ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={t("tracking.callDispatch")}
                  style={local.action}
                  onPress={() => void callDispatch()}
                >
                  <Ionicons name="call-outline" size={18} color={tokens.color.base.goldHi} />
                  <Text style={local.actionText}>{t("tracking.call")}</Text>
                </Pressable>
              ) : null}
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={
                  unread > 0 ? t("tracking.messageUnread", { count: unread }) : t("tracking.message")
                }
                style={local.action}
                onPress={() => {
                  markMessagesSeen(othersMessages);
                  setChatOpen(true);
                }}
              >
                <Ionicons name="chatbubble-ellipses-outline" size={18} color={tokens.color.base.goldHi} />
                <Text style={local.actionText}>{t("tracking.message")}</Text>
                {unread > 0 ? (
                  <View style={local.badge}>
                    <Text style={local.badgeText}>{unread}</Text>
                  </View>
                ) : null}
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t("tracking.share")}
                style={local.action}
                onPress={createShareLink}
              >
                <Ionicons name="share-social-outline" size={18} color={tokens.color.base.goldHi} />
                <Text style={local.actionText}>{t("tracking.share")}</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t(callUrl ? "tracking.actionsInfoWithCall" : "tracking.actionsInfo")}
                // Both spellings: the web build reads only the aria-* one.
                accessibilityState={{ expanded: infoOpen }}
                aria-expanded={infoOpen}
                style={local.info}
                onPress={() => setInfoOpen((open) => !open)}
              >
                <Ionicons name="information-circle-outline" size={20} color={tokens.color.semantic.textSecondary} />
              </Pressable>
            </View>
            {infoOpen ? (
              <Card style={{ gap: tokens.spacing[2] }}>
                {callUrl ? <Text style={s.cardDesc}>{t("tracking.callHint")}</Text> : null}
                <Text style={s.cardDesc}>{t("chat.monitored")}</Text>
                <Text style={s.cardDesc}>{t("tracking.shareHint")}</Text>
              </Card>
            ) : null}
            {shareUrl ? (
              <>
                <Text style={s.note}>{t("tracking.shareLinkReady")}</Text>
                <Text style={s.note} selectable>
                  {shareUrl}
                </Text>
              </>
            ) : null}
          </>
        )}

        {error ? <Text style={s.error}>{error}</Text> : null}

        {/* SOS from the moment the agent sets off until the end (J3),
            always with the line about 112 next to it. */}
        {clientCanRaiseSos(mission.status) ? (
          <>
            <Disclaimer112 text={t("legal.not112")} compact />
            <HoldPressable
              accessibilityRole="button"
              accessibilityLabel={t("sos.holdLabel")}
              style={{
                alignSelf: "center",
                width: 140,
                height: 140,
                borderRadius: 70,
                backgroundColor: tokens.color.base.danger,
                alignItems: "center",
                justifyContent: "center",
                marginTop: tokens.spacing[6],
                opacity: 0.5 + holdProgress * 0.5,
                transform: [{ scale: 1 + holdProgress * 0.06 }],
              }}
              onPressIn={startSosHold}
              onPressOut={cancelSosHold}
            >
              <Text style={{ color: "#fff", fontWeight: "800", fontSize: 20 }}>SOS</Text>
            </HoldPressable>
            <Text style={[s.note, local.sosHint]}>{t("sos.holdHint")}</Text>
          </>
        ) : null}

        {mission.status === "active" ? (
          <>
            {mission.service_key === "protect_ride" && mission.wait_at_destination_minutes ? (
              <ContinueRideButton
                missionId={missionId}
                city={mission.city}
                currentDestinationAddress={mission.destination_address}
                waitAtDestinationMinutes={mission.wait_at_destination_minutes}
                onError={setError}
                onContinued={load}
              />
            ) : mission.service_key === "escort" || mission.service_key === "hourly" ? (
              // An extension is sold in the sizes the server offers.
              // Protect Ride has none (the server refuses one), so it
              // gets no button.
              // Near the end of the booked time the button moves to the
              // top of the screen, next to the question (see above), so
              // it is shown here only before that.
              timeStatus && timeStatus.phase !== "running" ? null : (
                extendControl
              )
            ) : null}
          </>
        ) : null}

        {unfinished ? (
          <Card style={{ gap: tokens.spacing[3] }}>
            <Text style={s.cardTitle}>{t("tracking.unfinishedTitle")}</Text>
            <Text style={s.cardDesc}>{t("tracking.unfinishedBody")}</Text>
            {againHref ? (
              <Button label={t("tracking.unfinishedResume")} loading={resumeBusy} onPress={resumeBooking} />
            ) : null}
          </Card>
        ) : null}

        {/* The app cancels a mission only until an agent accepts it, and
            until then it costs nothing (cancel_mission_by_client()). The
            button says so (H2) and asks once more before it cancels: a
            mission is not called off by a slip of the finger. */}
        {["draft", "quoted", "review", "confirmed"].includes(mission.status) ? (
          confirmingCancel ? (
            <Card style={{ gap: tokens.spacing[3] }}>
              <Text style={s.cardTitle}>{t(unfinished ? "booking.abandonConfirm" : "tracking.cancelConfirmTitle")}</Text>
              <Text style={s.cardDesc}>{t(unfinished ? "tracking.unfinishedDropNote" : "quote.cancelFreeNow")}</Text>
              <View style={local.confirmRow}>
                <Button
                  variant="ghost"
                  size="sm"
                  label={t("tracking.cancelConfirmNo")}
                  onPress={() => setConfirmingCancel(false)}
                />
                <Button variant="ghost" size="sm" label={t("tracking.cancelConfirmYes")} onPress={cancelMission} />
              </View>
            </Card>
          ) : (
            <Button
              label={t(unfinished ? "booking.abandon" : "tracking.cancelFree")}
              variant="ghost"
              loading={cancelBusy}
              onPress={() => setConfirmingCancel(true)}
            />
          )
        ) : null}

        {/* After that a dispatcher closes it, and the fee rule applies:
            the client is told how, and what it costs. The free interval
            counts only while the agent has not left. */}
        {["assigned", "enroute", "arrived"].includes(mission.status) ? (
          <Text style={s.note}>
            {t("tracking.cancelAfterAccept")}
            {cancelTerms
              ? ` ${t(
                  mission.status === "assigned" && mission.scheduled_at
                    ? "tracking.cancelAfterAcceptFeeScheduled"
                    : "tracking.cancelAfterAcceptFee",
                  {
                    min: cancelTerms.freeMinutes,
                    pct: Math.round(cancelTerms.feePct * 100),
                    minimum: formatMoney(cancelTerms.feeMinimum),
                  }
                )}`
              : ""}
          </Text>
        ) : null}

        {mission.status === "done" ? (
          <>
            <Text style={s.title}>{t("summary.headline")}</Text>
            {receipt ? (
              <Card style={{ gap: tokens.spacing[2] }}>
                {receipt.lines.map((line, index) => (
                  <RowLine
                    key={`${line.label}-${index}`}
                    label={formatQuoteLineLabel(line.label, t, { city: mission.city, line, isNight: receipt.isNight })}
                    value={line.amount === 0 ? t("quote.included") : `${formatMoney(line.amount)} lei`}
                  />
                ))}
                <RowLine
                  label={t("summary.total")}
                  value={`${formatMoney(receipt.total)} lei`}
                  strong
                  gold
                  last={charged === null}
                />
                {charged !== null ? (
                  <RowLine label={t("summary.charged")} value={`${formatMoney(charged)} lei`} strong last />
                ) : null}
              </Card>
            ) : charged !== null ? (
              <Card style={{ gap: tokens.spacing[2] }}>
                <RowLine label={t("summary.charged")} value={`${formatMoney(charged)} lei`} strong last />
              </Card>
            ) : null}
            <Text style={s.note}>{t(charged === null ? "summary.note" : "summary.noteCharged")}</Text>
            {/* The rating, given once (K1). */}
            {missionId ? <MissionRating missionId={missionId} /> : null}
            {againHref ? (
              <Button label={t("summary.bookAgain")} onPress={() => router.push(againHref as never)} />
            ) : null}
            <Button
              label={t("tracking.finish")}
              variant={againHref ? "ghost" : "primary"}
              onPress={() => router.replace("/")}
            />
          </>
        ) : null}

        {/* A mission that is over, however it ended: a written message
            to dispatch about it (K3). Last on the screen, and quiet. */}
        {missionId && acceptsFeedback(mission.status) ? <MissionProblem missionId={missionId} /> : null}
      </ScrollView>
    </View>
  );
}

const local = StyleSheet.create({
  // Where the map will be, before there is a point to show on it.
  mapPending: {
    minHeight: 300,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: tokens.radius.lg,
    backgroundColor: "#101216",
  },
  // The status, laid over the top of the map. On the right, clear of
  // the map's own "Satelit" button on the left.
  statusOver: {
    position: "absolute",
    top: 10,
    right: 10,
    left: 100,
    alignItems: "flex-end",
  },
  liveLine: {
    gap: 2,
  },
  distance: {
    ...ui(800),
    fontSize: tokens.typography.size.h3,
    color: tokens.color.semantic.textPrimary,
  },
  arrival: {
    ...ui(600),
    fontSize: tokens.typography.size.body,
    color: tokens.color.semantic.textPrimary,
  },
  codeCard: {
    flexDirection: "row",
    alignItems: "center",
    gap: tokens.spacing[3],
  },
  codeText: {
    flex: 1,
    gap: 2,
  },
  codeLabel: {
    ...ui(700),
    fontSize: tokens.typography.size.small,
    color: tokens.color.semantic.textPrimary,
  },
  // The mission code: gold, widely spaced digits.
  code: {
    ...ui(800),
    fontSize: tokens.typography.size.h2,
    letterSpacing: 3,
    color: tokens.color.base.goldHi,
  },
  actions: {
    flexDirection: "row",
    gap: tokens.spacing[2],
  },
  // Icon above the label: three of them fit side by side on a phone.
  action: {
    flex: 1,
    minWidth: 0,
    alignItems: "center",
    justifyContent: "center",
    gap: 4,
    minHeight: 58,
    paddingVertical: tokens.spacing[2],
    borderRadius: tokens.radius.md,
    borderWidth: tokens.border.width,
    borderColor: tokens.color.semantic.border,
    backgroundColor: tokens.color.semantic.surfaceCard,
  },
  actionText: {
    ...ui(700),
    fontSize: tokens.typography.size.small,
    color: tokens.color.semantic.textPrimary,
  },
  // The "i": a narrow button of its own beside the others.
  info: {
    width: 50,
    minHeight: 58,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: tokens.radius.md,
    borderWidth: tokens.border.width,
    borderColor: tokens.color.semantic.border,
    backgroundColor: tokens.color.semantic.surfaceCard,
  },
  codeGap: {
    color: tokens.color.semantic.textTertiary,
  },
  sosHint: {
    textAlign: "center",
  },
  badge: {
    position: "absolute",
    top: 6,
    right: 10,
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
  confirmRow: {
    flexDirection: "row",
    justifyContent: "flex-end",
    gap: tokens.spacing[2],
  },
});

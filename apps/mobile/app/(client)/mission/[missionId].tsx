import { useCallback, useEffect, useRef, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, Share, Text, TextInput, View } from "react-native";
import { useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import { useTranslation } from "react-i18next";
import { bookedTimeStatus, formatMoney } from "@protego/domain";
import { Banner, Button, Card, Disclaimer112, Map, RowLine, StatusPill, tokens, type MissionDisplayStatus } from "@protego/ui";
import { formatQuoteLineLabel, type QuoteLineExtras } from "../../../lib/quote-lines";
import { supabase } from "../../../lib/supabase";
import { useAuth } from "../../../lib/auth-context";
import { cancelMissionPayment, previewOveragePrice } from "../../../lib/payments";
import { computeRoute, geocodeAddress } from "../../../lib/places";
import { bookingStyles as s } from "../../../lib/booking-styles";
import { formatTime } from "../../../lib/format";
import { PUBLIC_WEB_URL } from "../../../lib/public-web";
import { OverageButton } from "../../../lib/overage-button";
import { ContinueRideButton } from "../../../lib/continue-ride-button";

interface MissionInfo {
  status: string;
  pickup_address: string | null;
  destination_address: string | null;
  verification_code: string | null;
  mobility: string;
  city: string;
  wait_at_destination_minutes: number | null;
  started_at: string | null;
  duration_hours: number | null;
  scheduled_at: string | null;
  service_id: string;
  /** Set when a dispatcher closed the mission: whose doing it was, and what the client owes for it. */
  close_cause: string | null;
  close_fee: number | null;
  /** Round trip: the way back was booked; when the agent set off back, if they have. */
  round_trip_requested: boolean;
  return_started_at: string | null;
  service_key: string | null;
}

/** An extension is sold in the service's own step: 30 minutes for an Escort, an hour for Hourly. */
const EXTENSION_STEP_HOURS: Record<string, number> = { escort: 0.5, hourly: 1 };

interface ReceiptLine extends QuoteLineExtras {
  label: string;
  amount: number;
}

interface ChatMessage {
  id: string;
  sender_id: string;
  body: string;
  created_at: string;
}

const SOS_HOLD_MS = 3000;

// While a mission is in one of these states it can change without the
// client doing anything, so the screen refreshes itself.
const LIVE_STATUSES = ["review", "confirmed", "assigned", "enroute", "arrived", "active"];
const LIVE_REFRESH_MS = 6000;
// A mission that is over. There is no agent left to verify, call or
// write to, so the code, the call and share buttons and the chat box
// are not shown (they stayed on screen after a mission was closed or
// ended; seen in the live test of 2026-12-05).
const OVER_STATUSES = ["done", "cancelled_client", "cancelled_agent", "cancelled_dispatcher", "no_agent_available"];

// What the screen says before an agent is on the way. From "enroute"
// on, the status pill takes over (tracking.enroute … tracking.done).
const PRE_DEPARTURE_TITLE_KEY: Record<string, string> = {
  draft: "tracking.unfinished",
  quoted: "tracking.unfinished",
  review: "review.pill",
  confirmed: "tracking.confirmed",
  assigned: "tracking.assigned",
  cancelled_client: "tracking.cancelled",
  cancelled_dispatcher: "tracking.cancelled",
};

/**
 * Client's live mission screen (design `tracking.*`/`chat.*`/`sos.*`) —
 * reached from the booking wizard's result screen once a mission is
 * confirmed. Pass B (2026-08-07): now uses the real Map slot component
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
  const [loadError, setLoadError] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<{ lines: ReceiptLine[]; total: number; isNight: boolean } | null>(null);
  const [cancelBusy, setCancelBusy] = useState(false);
  // The cancellation terms (closed decision 22) for this service and
  // city, from pricing_config: said next to the cancel button.
  const [cancelTerms, setCancelTerms] = useState<{ freeMinutes: number; feePct: number; feeMinimum: number } | null>(
    null
  );
  const [position, setPosition] = useState<{ lat: number; lng: number; recorded_at: string } | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [messageBody, setMessageBody] = useState("");
  const [shareUrl, setShareUrl] = useState<string | null>(null);
  const [sosEventId, setSosEventId] = useState<string | null>(null);
  const [holdProgress, setHoldProgress] = useState(0);
  // For the question "do you extend?": how many extensions are paid for,
  // and the clock as of the last refresh (every few seconds while live).
  const [paidExtensions, setPaidExtensions] = useState(0);
  const [nowMs, setNowMs] = useState(() => Date.now());
  // What one more step costs, shown on the button before the client
  // taps it, and the moment an extension was last paid for (the bank's
  // confirmation reaches the server a few seconds after the card form
  // closes; until then the screen says the payment was received).
  const [extensionPrice, setExtensionPrice] = useState<number | null>(null);
  const [extensionPaid, setExtensionPaid] = useState<{ atMs: number; countBefore: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const holdInterval = useRef<ReturnType<typeof setInterval> | null>(null);
  const holdStart = useRef<number>(0);
  const [routeInfo, setRouteInfo] = useState<{
    origin: { lat: number; lng: number } | null;
    destination: { lat: number; lng: number } | null;
    polyline: string | null;
  } | null>(null);
  const routeFetchKeyRef = useRef<string | null>(null);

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
      .select("status, pickup_address, destination_address, verification_code, mobility, city, wait_at_destination_minutes, started_at, duration_hours, scheduled_at, service_id, close_cause, close_fee, round_trip_requested, return_started_at, services(key)")
      .eq("id", missionId)
      .single();
    const timeout = new Promise<{ data: null; error: { message: string } }>((resolve) =>
      setTimeout(() => resolve({ data: null, error: { message: "timeout" } }), 10000)
    );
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
      // same way the agent's brief and the final charge count them.
      const { data: extensionCount } = await supabase.rpc("mission_paid_extension_count", {
        p_mission_id: missionId,
      });
      setPaidExtensions(extensionCount ?? 0);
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
    }
  }, [missionId, session]);

  const missionServiceId = mission?.service_id ?? null;
  const missionCity = mission?.city ?? null;
  useEffect(() => {
    if (!missionServiceId || !missionCity) return;
    let cancelled = false;
    supabase
      .from("pricing_config")
      .select("free_cancel_minutes, cancellation_fee_pct, cancellation_fee_minimum")
      .eq("service_id", missionServiceId)
      .eq("city", missionCity)
      .single()
      .then(({ data }) => {
        if (cancelled || !data) return;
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

  // The price of one more step is read from the server (never worked
  // out here), once the mission is active and again after each paid
  // extension, since the next one is priced from the time bought so far.
  const liveServiceKey = mission?.service_key ?? null;
  useEffect(() => {
    const stepHours = liveServiceKey ? EXTENSION_STEP_HOURS[liveServiceKey] : undefined;
    if (!missionId || liveStatus !== "active" || !stepHours) return;
    let stale = false;
    void previewOveragePrice(missionId, stepHours).then((price) => {
      if (!stale) setExtensionPrice(price);
    });
    return () => {
      stale = true;
    };
  }, [missionId, liveStatus, liveServiceKey, paidExtensions]);

  // Pass B: geocode/route-compute once per distinct address pair, not
  // on every load()/focus cycle — missions only store text addresses,
  // never coordinates, so this is the one place that turns them into
  // pins for the Map slot. Cached via a ref key so a poll/refocus that
  // re-fetches the same mission row doesn't re-call Google every time.
  useEffect(() => {
    const pickup = mission?.pickup_address;
    const destination = mission?.destination_address;
    if (!pickup) {
      routeFetchKeyRef.current = null;
      // eslint-disable-next-line react-hooks/set-state-in-effect -- clearing stale route info when the address disappears (e.g. mission not yet loaded) is intentional
      setRouteInfo(null);
      return;
    }
    const key = `${pickup}|${destination ?? ""}`;
    if (routeFetchKeyRef.current === key) return;
    routeFetchKeyRef.current = key;

    let cancelled = false;
    if (destination) {
      computeRoute({ originAddress: pickup, destinationAddress: destination })
        .then((route) => {
          if (!cancelled) setRouteInfo(route);
        })
        .catch(() => {
          if (!cancelled) setRouteInfo(null);
        });
    } else {
      geocodeAddress(pickup)
        .then((result) => {
          if (!cancelled) {
            setRouteInfo(result ? { origin: { lat: result.lat, lng: result.lng }, destination: null, polyline: null } : null);
          }
        })
        .catch(() => {
          if (!cancelled) setRouteInfo(null);
        });
    }
    return () => {
      cancelled = true;
    };
  }, [mission?.pickup_address, mission?.destination_address]);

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

  async function logMaskedCall() {
    if (!missionId || !session) return;
    await supabase.from("call_intents").insert({
      mission_id: missionId,
      initiated_by: session.user.id,
      purpose: "mission_call",
    });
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

  function startSosHold() {
    holdStart.current = Date.now();
    setHoldProgress(0);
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
    if (!missionId) return;
    const { data, error: sosError } = await supabase.rpc("trigger_sos", {
      p_mission_id: missionId,
      p_lat: position?.lat ?? undefined,
      p_lng: position?.lng ?? undefined,
    });
    if (sosError) {
      setError(sosError.message);
      return;
    }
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
    setCancelBusy(true);
    setError(null);
    try {
      const result = await cancelMissionPayment(missionId);
      setError(
        result.fee > 0
          ? t("quote.cancelFeeCharged", { amount: result.fee })
          : t("quote.cancelReleased")
      );
      await load();
    } catch (cancelError) {
      setError(cancelError instanceof Error ? cancelError.message : "eroare la anulare");
    }
    setCancelBusy(false);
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
          <Text style={[s.title, { color: tokens.color.base.danger }]}>{t("sos.activePill")}</Text>
          <Text style={s.intro}>{t("sos.body")}</Text>
          <Text style={s.note}>{t("sos.locationSent")}</Text>
          <Disclaimer112 text={t("legal.not112")} />
          <Pressable style={s.button} onPress={cancelFalseAlarm}>
            <Text style={s.buttonText}>{t("sos.cancelFalse")}</Text>
          </Pressable>
        </ScrollView>
      </View>
    );
  }

  // Five minutes before the booked time ends the client is asked whether
  // to extend; past the end, the screen says what is charged (C18).
  const extensionStepHours = mission.service_key ? EXTENSION_STEP_HOURS[mission.service_key] : undefined;
  const timeStatus =
    mission.status === "active" && extensionStepHours && mission.started_at && mission.duration_hours
      ? bookedTimeStatus({
          startedAt: new Date(mission.started_at),
          bookedHours: Number(mission.duration_hours),
          paidExtensionHours: paidExtensions * extensionStepHours,
          now: new Date(nowMs),
        })
      : null;
  // In the unit the client booked in: minutes for an Escort, hours for Hourly.
  const formatBooked = (hours: number) =>
    mission.service_key === "escort"
      ? t("quote.minuteCount", { count: Math.round(hours * 60) })
      : t("quote.hourCount", { count: hours });
  const extendBaseLabel = t(mission.service_key === "escort" ? "tracking.extendHalfHour" : "tracking.extendHour");
  const extendLabel =
    extensionPrice !== null
      ? t("tracking.extendWithPrice", { label: extendBaseLabel, amount: formatMoney(extensionPrice) })
      : extendBaseLabel;
  const payLabelFor = (total: number) => t("pay.holdCta", { amount: formatMoney(total) });
  const onExtensionPaid = () => {
    setExtensionPaid({ atMs: Date.now(), countBefore: paidExtensions });
    void load({ quiet: true });
  };
  // Shown from the moment the card form closes until the server counts
  // the extension, for a minute at most.
  const extensionPending =
    extensionPaid !== null && paidExtensions <= extensionPaid.countBefore && nowMs - extensionPaid.atMs < 60000;

  return (
    <View style={s.container}>
      <ScrollView contentContainerStyle={s.scroll}>
        {["enroute", "arrived", "active", "done"].includes(mission.status) ? (
          <StatusPill
            status={mission.status as MissionDisplayStatus}
            label={t(`tracking.${mission.status}` as "tracking.enroute", { eta: "—", code: mission.verification_code ?? "" })}
          />
        ) : (
          <Text style={s.title}>{t(PRE_DEPARTURE_TITLE_KEY[mission.status] ?? "tracking.unfinished")}</Text>
        )}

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

        {/* What is booked, against the clock: the same card the agent
            sees. After a paid extension it shows the new end, which is
            how the client knows the extension went through. */}
        {timeStatus && extensionStepHours ? (
          <Card style={{ gap: tokens.spacing[1] }}>
            <Text style={s.label}>{t("tracking.bookedTime")}</Text>
            <Text style={s.cardTitle}>
              {t("tracking.bookedUntil", {
                duration: formatBooked(Number(mission.duration_hours ?? 0) + paidExtensions * extensionStepHours),
                time: formatTime(timeStatus.endsAt),
              })}
            </Text>
            {paidExtensions > 0 ? (
              <Text style={s.cardDesc}>
                {t("tracking.extended", { duration: formatBooked(paidExtensions * extensionStepHours) })}
              </Text>
            ) : null}
            {extensionPending ? <Text style={s.cardDesc}>{t("tracking.extensionPending")}</Text> : null}
          </Card>
        ) : null}

        {/* The question about extending goes first on the screen, where it
            is seen without scrolling, with its own button. The same
            button stays in its usual place further down. */}
        {timeStatus && timeStatus.phase !== "running" && extensionStepHours ? (
          <>
            {timeStatus.phase === "ending" ? (
              <Banner tone="info" title={t("tracking.endingSoonTitle")}>
                {t("tracking.endingSoon", { minutes: t("quote.minuteCount", { count: timeStatus.minutesLeft }) })}
              </Banner>
            ) : (
              <Banner tone="warn" title={t("tracking.timeOverTitle")}>
                {t("tracking.timeOver")}
              </Banner>
            )}
            <OverageButton
              missionId={missionId}
              hours={extensionStepHours}
              label={extendLabel}
              payLabelFor={payLabelFor}
              onError={setError}
              onPaid={onExtensionPaid}
            />
            <Text style={s.note}>{t("tracking.extendNote")}</Text>
          </>
        ) : null}

        {routeInfo?.origin || position ? (
          <>
            <Map
              height={240}
              labels={{ satellite: t("tracking.mapSatellite"), map: t("tracking.mapDrawn") }}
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
                ...(position
                  ? [{ id: "agent", kind: "agent" as const, lat: position.lat, lng: position.lng }]
                  : []),
              ]}
              encodedPolyline={routeInfo?.polyline ?? null}
            />
            {position ? (
              <Text style={s.note}>{formatTime(position.recorded_at, { seconds: true })}</Text>
            ) : null}
          </>
        ) : (
          <View style={[s.card, { backgroundColor: "#101216", alignItems: "center", minHeight: 140, justifyContent: "center" }]}>
            <Text style={s.note}>{t("tracking.positionPending")}</Text>
          </View>
        )}

        {OVER_STATUSES.includes(mission.status) ? null : (
          <>
            {mission.verification_code ? (
              <Text style={s.quoteTotal}>{mission.verification_code}</Text>
            ) : null}

            <View style={s.row}>
              <Pressable style={s.chip} onPress={logMaskedCall}>
                <Text style={s.chipText}>{t("tracking.call")}</Text>
              </Pressable>
              <Pressable style={s.chip} onPress={createShareLink}>
                <Text style={s.chipText}>{t("tracking.share")}</Text>
              </Pressable>
            </View>
            {shareUrl ? (
              <>
                <Text style={s.note}>{t("tracking.shareLinkReady")}</Text>
                <Text style={s.note} selectable>
                  {shareUrl}
                </Text>
              </>
            ) : null}
            <Text style={s.note}>{t("tracking.shareHint")}</Text>
            <Text style={s.note}>{t("tracking.maskedCall")}</Text>

            <Text style={s.label}>{t("chat.monitored")}</Text>
            <View style={{ gap: tokens.spacing[2] }}>
              {messages.map((message) => (
                <View
                  key={message.id}
                  style={[
                    s.card,
                    message.sender_id === session?.user.id ? s.cardSelected : null,
                  ]}
                >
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
          </>
        )}

        {error ? <Text style={s.error}>{error}</Text> : null}

        {mission.status === "active" ? (
          <>
            <Disclaimer112 text={t("legal.not112")} compact />
            <Pressable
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
            </Pressable>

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
              // An extension is sold in the service's own step: 30 minutes
              // for an Escort, an hour for Hourly. Protect Ride has none
              // (the server refuses one), so it gets no button.
              // Near the end of the booked time the button moves to the
              // top of the screen, next to the question (see above), so
              // it is shown here only before that.
              timeStatus && timeStatus.phase !== "running" ? null : (
                <>
                  <OverageButton
                    missionId={missionId}
                    hours={mission.service_key === "escort" ? 0.5 : 1}
                    label={extendLabel}
                    payLabelFor={payLabelFor}
                    onError={setError}
                    onPaid={onExtensionPaid}
                  />
                  <Text style={s.note}>{t("tracking.extendNote")}</Text>
                </>
              )
            ) : null}
          </>
        ) : null}

        {/* The app cancels a mission only until an agent accepts it, and
            until then it costs nothing (cancel_mission_by_client()). */}
        {["draft", "quoted", "review", "confirmed"].includes(mission.status) ? (
          <>
            <Text style={s.note}>{t("quote.cancelFreeNow")}</Text>
            <Button label={t("common.cancel")} variant="ghost" loading={cancelBusy} onPress={cancelMission} />
          </>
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
                <RowLine label={t("summary.total")} value={`${formatMoney(receipt.total)} lei`} strong gold last />
              </Card>
            ) : null}
            <Text style={s.note}>{t("summary.note")}</Text>
            <Button label={t("tracking.finish")} onPress={() => router.replace("/")} />
          </>
        ) : null}
      </ScrollView>
    </View>
  );
}

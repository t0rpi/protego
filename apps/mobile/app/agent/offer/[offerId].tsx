import { useEffect, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, Text, View } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useTranslation } from "react-i18next";
import {
  agentAtTheWheel,
  formatOfferCountdown,
  isCertificateRefusal,
  isDrivingLicenceRefusal,
  isTeamMission,
  isTeamNeedsDriverRefusal,
  offerDistanceKm,
  secondsUntilOfferExpires,
} from "@protego/domain";
import { supabase } from "../../../lib/supabase";
import { bookingStyles as s } from "../../../lib/booking-styles";
import { describeAddons } from "../../../lib/addons";
import { AGENT_MOBILITY_KEY, AT_THE_WHEEL_KEY, DRESS_CODE_KEY, SERVICE_TITLE_KEY } from "../../../lib/enum-labels";
import { formatDayLabel, formatTime } from "../../../lib/format";
import { getCurrentDevicePosition } from "../../../lib/gps-location";

interface Brief {
  mission_id: string;
  service_key: string;
  city: string;
  duration_hours: number | null;
  /** The length of the way, for a mission sold by distance; null otherwise. */
  distance_km: number | null;
  /** The length of a way back that ends at another address; the address itself comes with the accepted mission. */
  return_distance_km: number | null;
  /**
   * About where the meeting place is: the point rounded by the server to
   * a cell of about a kilometre. Null when the client confirmed no point
   * on the map. The address itself comes with the accepted mission.
   */
  pickup_area: { lat: number; lng: number } | null;
  /** When the client wants it to start; null means now. */
  scheduled_at: string | null;
  dress_code: string;
  mobility: string;
  /** With the client's own car: the client is at the wheel, not the agent. */
  client_drives: boolean;
  /** Whether the company has this agent's driving licence verified and unexpired. */
  can_drive: boolean;
  party_size: number | null;
  /** More than one: a team mission, which starts when every agent asked for has accepted. */
  agent_count: number | null;
  offer_expires_at: string;
  wait_at_destination_minutes: number | null;
  accompany_inside_minutes: number | null;
  route_stop_requested: boolean | null;
  round_trip_requested: boolean | null;
}

/**
 * Incoming mission offer (agentApp.offerTitle) — a countdown to the
 * offer's own expires_at (three minutes during the pilot), zone-only
 * location (no pickup/destination address — agentApp.addressAfter),
 * accept/decline. The estimated-earnings figure design copy implies
 * (agentApp.earnings) isn't computable client-side without the mission's
 * quote (which the agent doesn't have access to before acceptance, by
 * design — see agent_mission_briefs) — shown only once available.
 */
export default function OfferScreen() {
  const { t } = useTranslation();
  const router = useRouter();
  const { offerId } = useLocalSearchParams<{ offerId: string }>();

  const [brief, setBrief] = useState<Brief | null>(null);
  const [secondsLeft, setSecondsLeft] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ownPosition, setOwnPosition] = useState<{ lat: number; lng: number } | null>(null);
  // "taken": another agent accepted first (the offer goes to every
  // available agent at once). "withdrawn": dispatch closed the mission
  // or pulled the offer back.
  const [resolved, setResolved] = useState<"accepted" | "declined" | "expired" | "taken" | "withdrawn" | null>(
    null
  );

  useEffect(() => {
    if (!offerId) return;
    supabase
      .from("agent_mission_briefs")
      .select(
        "mission_id, service_key, city, duration_hours, distance_km, scheduled_at, dress_code, mobility, party_size, agent_count, offer_expires_at, wait_at_destination_minutes, accompany_inside_minutes, route_stop_requested, round_trip_requested, client_drives, can_drive, return_distance_km, pickup_area_lat, pickup_area_lng"
      )
      .eq("offer_id", offerId)
      .single()
      .then(({ data }) => {
        if (!data?.mission_id) return;
        setBrief({
          mission_id: data.mission_id,
          service_key: data.service_key ?? "",
          city: data.city ?? "",
          duration_hours: data.duration_hours,
          distance_km: data.distance_km ?? null,
          return_distance_km: data.return_distance_km ?? null,
          pickup_area:
            data.pickup_area_lat !== null &&
            data.pickup_area_lat !== undefined &&
            data.pickup_area_lng !== null &&
            data.pickup_area_lng !== undefined
              ? { lat: Number(data.pickup_area_lat), lng: Number(data.pickup_area_lng) }
              : null,
          scheduled_at: data.scheduled_at ?? null,
          dress_code: data.dress_code ?? "",
          mobility: data.mobility ?? "",
          client_drives: data.client_drives ?? false,
          can_drive: data.can_drive ?? false,
          party_size: data.party_size,
          agent_count: data.agent_count,
          offer_expires_at: data.offer_expires_at ?? new Date().toISOString(),
          wait_at_destination_minutes: data.wait_at_destination_minutes,
          accompany_inside_minutes: data.accompany_inside_minutes,
          route_stop_requested: data.route_stop_requested,
          round_trip_requested: data.round_trip_requested,
        });
      });
  }, [offerId]);

  // Where the agent is, read once and only if the phone already lets
  // the app know: an offer lasts three minutes, and a question about
  // permissions on top of it would cost the agent the offer. Without a
  // position the offer says the city alone, as it always did.
  const hasArea = brief?.pickup_area != null;
  useEffect(() => {
    if (!hasArea) return;
    let cancelled = false;
    getCurrentDevicePosition({ quiet: true })
      .then((position) => {
        if (cancelled) return;
        setOwnPosition(position.status === "ok" ? { lat: position.lat, lng: position.lng } : null);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [hasArea]);

  useEffect(() => {
    if (!brief || resolved) return;
    const tick = () => setSecondsLeft(secondsUntilOfferExpires(brief.offer_expires_at));
    tick();
    const interval = setInterval(tick, 1000);
    return () => clearInterval(interval);
  }, [brief, resolved]);

  useEffect(() => {
    if (secondsLeft === 0 && !resolved && offerId) {
      // Reacting to the countdown crossing zero (an external timer, not
      // React state) is exactly what this effect is for — the setState
      // here mirrors that external event, it isn't a derived-from-props
      // computation that belongs in render.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setResolved("expired");
      supabase.rpc("expire_mission_offer", { p_offer_id: offerId });
    }
  }, [secondsLeft, resolved, offerId]);

  // The offer can be closed from the other side while this screen is
  // open: a colleague accepts first, or dispatch closes the mission. The
  // agent is told so, instead of watching a countdown for an offer that
  // is no longer there.
  useEffect(() => {
    if (!offerId || !brief || resolved) return;
    const interval = setInterval(async () => {
      const { data } = await supabase
        .from("agent_mission_briefs")
        .select("offer_status, mission_status")
        .eq("offer_id", offerId)
        .maybeSingle();
      if (!data || data.offer_status === "pending" || data.offer_status === "accepted") return;
      if (["assigned", "enroute", "arrived", "active", "done"].includes(data.mission_status ?? "")) {
        setResolved("taken");
      } else if (data.offer_status === "expired" && data.mission_status === "confirmed") {
        setResolved("expired");
      } else {
        setResolved("withdrawn");
      }
    }, 3000);
    return () => clearInterval(interval);
  }, [offerId, brief, resolved]);

  // For now and for one agent: accepting is setting off.
  const setsOffNow = Boolean(brief) && !brief?.scheduled_at && !isTeamMission(brief?.agent_count);
  const atTheWheel = brief
    ? agentAtTheWheel({
        mobility: brief.mobility,
        clientDrives: brief.client_drives,
        agentCount: brief.agent_count,
        agentCanDrive: brief.can_drive,
      })
    : null;

  async function accept() {
    if (!offerId || !brief) return;
    setBusy(true);
    setError(null);
    const { error: acceptError } = await supabase.rpc("accept_mission_offer", { p_offer_id: offerId });
    if (acceptError) {
      setBusy(false);
      // A colleague accepted a moment earlier (PT003).
      if (acceptError.code === "PT003" || acceptError.message.includes("offer_taken")) {
        setResolved("taken");
        return;
      }
      setError(
        isCertificateRefusal(acceptError)
          ? t("agentApp.certificateRefused")
          : isDrivingLicenceRefusal(acceptError)
            ? t("agentApp.licenceRefused")
            : isTeamNeedsDriverRefusal(acceptError)
              ? t("agentApp.teamNeedsDriver")
              : acceptError.message
      );
      return;
    }
    // One press, not three (founder, 2026-12-23: "când pornește spre
    // client parcă agentul apasă de 2 ori în 2 pași"). Accepting used to
    // lead to a screen whose button said "Pornește spre client" but only
    // opened the mission, where a second "Pornește spre client" did the
    // setting off. Now a mission that is for now, with one agent, is
    // accepted and set off for in the same press, as the button says;
    // any other is accepted and its screen opens. What happened is said
    // at the top of that screen (the confirmation the P2c fix asked for).
    // Accepted: the countdown and the watch on the offer stop here.
    setResolved("accepted");
    if (setsOffNow) {
      // The same step the mission screen's button takes. If it does not
      // go through, that button is still there.
      await supabase.from("missions").update({ status: "enroute" }).eq("id", brief.mission_id);
    }
    router.replace(`/agent/mission/${brief.mission_id}?accepted=1`);
  }

  async function decline() {
    if (!offerId) return;
    setBusy(true);
    await supabase.rpc("decline_mission_offer", { p_offer_id: offerId });
    setBusy(false);
    setResolved("declined");
  }

  if (!brief) {
    return (
      <View style={s.container}>
        <ActivityIndicator color="#C9A227" />
      </View>
    );
  }

  // Accepted, and on the way to the mission's screen.
  if (resolved === "accepted") {
    return (
      <View style={s.container}>
        <ActivityIndicator color="#C9A227" />
      </View>
    );
  }

  if (resolved === "declined" || resolved === "expired" || resolved === "taken" || resolved === "withdrawn") {
    const closedNote = {
      declined: t("agentApp.declined"),
      expired: t("agentApp.expired"),
      taken: t("agentApp.offerTaken"),
      withdrawn: t("agentApp.offerWithdrawn"),
    }[resolved];
    return (
      <View style={s.container}>
        <ScrollView contentContainerStyle={s.scroll}>
          <Text style={s.note}>{closedNote}</Text>
          <Pressable style={s.button} onPress={() => router.replace("/agent")}>
            <Text style={s.buttonText}>{t("common.close")}</Text>
          </Pressable>
        </ScrollView>
      </View>
    );
  }


  const addons = describeAddons(brief, t);
  const distanceKm = offerDistanceKm(ownPosition, brief.pickup_area);

  return (
    <View style={s.container}>
      <ScrollView contentContainerStyle={s.scroll}>
        <Text style={s.title}>{t("agentApp.offerTitle")}</Text>
        <Text style={s.quoteTotal}>{secondsLeft === null ? "…" : formatOfferCountdown(secondsLeft)}</Text>

        <View style={s.card}>
          <Text style={s.label}>{t("agentApp.service")}</Text>
          <Text style={s.cardTitle}>
            {SERVICE_TITLE_KEY[brief.service_key] ? t(SERVICE_TITLE_KEY[brief.service_key]) : brief.service_key}
          </Text>

          {/* When: the first thing an agent weighs an offer by. */}
          <Text style={s.label}>{t("agentApp.when")}</Text>
          <Text style={s.cardDesc}>
            {brief.scheduled_at
              ? t("agentApp.whenAt", { day: formatDayLabel(brief.scheduled_at), time: formatTime(brief.scheduled_at) })
              : t("agentApp.whenNow")}
          </Text>

          <Text style={s.label}>{t("agentApp.pickupZone")}</Text>
          {/* How far the meeting place is: a straight line from where the
              agent is to an area of about a kilometre around it. Never
              the address (founder, 2026-12-23 and 2026-12-24). On the
              city's own line: an offer lasts three minutes and the
              button to accept must not be pushed off a small screen. */}
          <Text style={s.cardDesc}>
            {distanceKm !== null ? t("agentApp.offerCityDistance", { city: brief.city, km: distanceKm }) : brief.city}
          </Text>
          <Text style={s.note}>{t("agentApp.addressAfter")}</Text>

          {brief.duration_hours ? (
            <>
              <Text style={s.label}>{t("agentApp.duration")}</Text>
              {/* In the unit the client booked in: minutes for an Escort
                  (30-minute steps), hours for the rest. */}
              <Text style={s.cardDesc}>
                {brief.service_key === "escort"
                  ? t("quote.minuteCount", { count: Math.round(brief.duration_hours * 60) })
                  : t("quote.hourCount", { count: brief.duration_hours })}
              </Text>
            </>
          ) : null}

          {/* How long the way is, where the mission is one way to go:
              the agent weighs the offer by it (founder, 2026-12-23). */}
          {brief.service_key === "protect_ride" && brief.distance_km && Number(brief.distance_km) > 0 ? (
            <>
              <Text style={s.label}>{t("agentApp.tripLength")}</Text>
              <Text style={s.cardDesc}>
                {t("agentApp.tripKm", { km: Math.max(1, Math.round(Number(brief.distance_km))) })}
              </Text>
            </>
          ) : null}

          {brief.party_size ? (
            <>
              <Text style={s.label}>{t("agentApp.partySize")}</Text>
              <Text style={s.cardDesc}>{t("booking.partyCount", { count: brief.party_size })}</Text>
            </>
          ) : null}

          {isTeamMission(brief.agent_count) ? (
            <Text style={s.cardDesc}>{t("agentApp.offerTeam", { count: brief.agent_count ?? 2 })}</Text>
          ) : null}

          {addons.length > 0 ? (
            <>
              <Text style={s.label}>{t("agentApp.addons")}</Text>
              {addons.map((line) => (
                <Text style={s.cardDesc} key={line}>
                  {line}
                </Text>
              ))}
            </>
          ) : null}

          {/* The client is not asked about dress for Protect Ride. */}
          {brief.service_key === "protect_ride" ? null : (
            <>
              <Text style={s.label}>{t("agentApp.dress")}</Text>
              <Text style={s.cardDesc}>
                {DRESS_CODE_KEY[brief.dress_code] ? t(DRESS_CODE_KEY[brief.dress_code]) : brief.dress_code}
              </Text>
            </>
          )}

          <Text style={s.label}>{t("agentApp.vehicle")}</Text>
          <Text style={s.cardDesc}>{AGENT_MOBILITY_KEY[brief.mobility] ? t(AGENT_MOBILITY_KEY[brief.mobility]) : brief.mobility}</Text>

          {/* Before accepting, the agent knows whether they will drive
              (founder, 2026-12-23). */}
          {atTheWheel ? (
            <>
              <Text style={s.label}>{t("agentApp.drivesLabel")}</Text>
              <Text style={s.cardDesc}>{t(AT_THE_WHEEL_KEY[atTheWheel])}</Text>
            </>
          ) : null}
        </View>

        {error ? <Text style={s.error}>{error}</Text> : null}

        <Pressable
          accessibilityRole="button"
          style={[s.button, busy && s.buttonDisabled]}
          onPress={accept}
          disabled={busy}
        >
          {busy ? (
            <ActivityIndicator color="#161307" />
          ) : (
            <Text style={s.buttonText}>{t(setsOffNow ? "agentApp.acceptAndGo" : "agentApp.accept")}</Text>
          )}
        </Pressable>
        {setsOffNow ? <Text style={s.note}>{t("agentApp.acceptAndGoNote")}</Text> : null}
        <Pressable style={s.ghostButton} onPress={decline} disabled={busy}>
          <Text style={s.ghostButtonText}>{t("agentApp.decline")}</Text>
        </Pressable>
      </ScrollView>
    </View>
  );
}

import { useCallback, useEffect, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useFocusEffect, useRouter } from "expo-router";
import { useTranslation } from "react-i18next";
import { formatMoney } from "@protego/domain";
import { CardSkeleton, tokens } from "@protego/ui";
import { supabase } from "../../../lib/supabase";
import { BrandHeader } from "../../../lib/brand-lockup";
import { useAuth } from "../../../lib/auth-context";
import { fetchOwnCertificate, type OwnCertificate } from "../../../lib/agent-certificate";
import { bookingStyles as s } from "../../../lib/booking-styles";
import { formatDayLabel, formatTime } from "../../../lib/format";
import { deviceLocationAccess, promptEnableLocation } from "../../../lib/gps-location";
import { AGENT_MISSION_STATUS_KEY, SERVICE_TITLE_KEY } from "../../../lib/enum-labels";

interface AgentRow {
  status: "in_review" | "approved" | "active" | "blocked";
  is_available: boolean;
  rating: number | null;
}

interface OfferBanner {
  offer_id: string;
  service_key: string;
  expires_at: string;
}

/** The agent has left for the client, is with them, or is protecting them. */
const UNDER_WAY = ["enroute", "arrived", "active"];

interface MissionBanner {
  mission_id: string;
  mission_status: string;
  service_key: string;
  /** When the client wants it to start; null means now. */
  scheduled_at: string | null;
}

/**
 * Agent home ("/agent"). M3: availability toggle, basic stats, and
 * entry points into whatever is currently active for this agent — a
 * pending offer (agentApp.offerTitle) or an already-assigned mission
 * (agentApp.missionNow / agentApp.missionNext). A documents-management screen (upload/renew)
 * is out of scope here — M3's brief lists availability/offer/brief/
 * status/checklist/incident/completion/earnings only; the docExpiry
 * banner below is read-only, sourced from the same agent_documents
 * table M1 already built.
 *
 * Lives at agent/(tabs)/index.tsx since 2026-12-03 — same URL
 * ("/agent"). The whole agent area moved under a real "agent" folder;
 * see agent/_layout.tsx for why.
 */
export default function AgentHomeScreen() {
  const { t } = useTranslation();
  const router = useRouter();
  const { session, loading } = useAuth();

  const [agent, setAgent] = useState<AgentRow | null>(null);
  const [missionsCount, setMissionsCount] = useState(0);
  const [weekEarnings, setWeekEarnings] = useState(0);
  const [expiringDocs, setExpiringDocs] = useState<{ days: number } | null>(null);
  const [certificate, setCertificate] = useState<OwnCertificate>({ state: "unknown" });
  const [offerBanner, setOfferBanner] = useState<OfferBanner | null>(null);
  const [missionBanner, setMissionBanner] = useState<MissionBanner | null>(null);
  const [toggling, setToggling] = useState(false);
  // Whether the app may read where the agent is. Without it an offer
  // says the city alone, not how far the meeting place is; nothing is
  // asked on the offer itself, which lasts three minutes, so it is said
  // here, where there is time.
  const [locationAccess, setLocationAccess] = useState<
    "granted" | "permission_denied" | "services_disabled" | "unavailable" | null
  >(null);
  const [locationAsked, setLocationAsked] = useState(false);

  const load = useCallback(async () => {
    if (!session) return;
    const uid = session.user.id;

    const { data: agentRow } = await supabase
      .from("agents")
      .select("status, is_available, rating")
      .eq("id", uid)
      .single();
    setAgent(agentRow);
    setCertificate(await fetchOwnCertificate(uid));

    const { count } = await supabase
      .from("mission_reports")
      .select("id", { count: "exact", head: true })
      .eq("agent_id", uid);
    setMissionsCount(count ?? 0);

    const weekStart = new Date();
    weekStart.setDate(weekStart.getDate() - 7);
    const { data: earningsRows } = await supabase
      .from("agent_earnings")
      .select("amount, created_at")
      .eq("agent_id", uid)
      .gte("created_at", weekStart.toISOString());
    setWeekEarnings((earningsRows ?? []).reduce((sum, row) => sum + Number(row.amount), 0));

    const soon = new Date();
    soon.setDate(soon.getDate() + 30);
    const { data: docs } = await supabase
      .from("agent_documents")
      .select("expires_at")
      .eq("agent_id", uid)
      .not("expires_at", "is", null)
      .lte("expires_at", soon.toISOString().slice(0, 10))
      .order("expires_at", { ascending: true })
      .limit(1);
    if (docs && docs.length > 0 && docs[0].expires_at) {
      const days = Math.ceil(
        (new Date(docs[0].expires_at).getTime() - Date.now()) / (1000 * 60 * 60 * 24)
      );
      setExpiringDocs({ days: Math.max(0, days) });
    } else {
      setExpiringDocs(null);
    }

    const { data: pendingOffer } = await supabase
      .from("agent_mission_briefs")
      .select("offer_id, service_key, offer_expires_at")
      .eq("offer_status", "pending")
      .order("offered_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    setOfferBanner(
      pendingOffer?.offer_id
        ? {
            offer_id: pendingOffer.offer_id,
            service_key: pendingOffer.service_key ?? "",
            expires_at: pendingOffer.offer_expires_at ?? new Date().toISOString(),
          }
        : null
    );

    const { data: activeMission } = await supabase
      .from("agent_mission_briefs")
      .select("mission_id, mission_status, service_key, scheduled_at")
      .eq("offer_status", "accepted")
      // "confirmed" with an accepted offer: a team that is still filling.
      .in("mission_status", ["confirmed", "assigned", "enroute", "arrived", "active"])
      .order("offered_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    setMissionBanner(
      activeMission?.mission_id
        ? {
            mission_id: activeMission.mission_id,
            mission_status: activeMission.mission_status ?? "",
            service_key: activeMission.service_key ?? "",
            scheduled_at: activeMission.scheduled_at ?? null,
          }
        : null
    );
  }, [session]);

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
      // Asked each time the screen comes back: the agent may have just
      // allowed the location in the phone's settings.
      let cancelled = false;
      deviceLocationAccess().then((access) => {
        if (!cancelled) setLocationAccess(access);
      });
      return () => {
        cancelled = true;
      };
    }, [load])
  );

  useEffect(() => {
    // P2b QA fix: without this, a new offer was only ever discovered on
    // the next Home-tab focus — since an offer's window is short (it was 45s then),
    // that discovery delay alone was enough to make it arrive already
    // expired. Realtime pushes the refetch the instant mission_offers
    // changes for this agent, while the app is actually open on Home.
    if (!session) return;
    // The topic is unique per subscription. supabase.channel() hands back
    // the existing channel when the topic is already in use, and adding a
    // listener to a channel that has subscribed throws. That happened every
    // time this screen mounted while an earlier copy was still going away
    // (back from the mission report, or a refreshed session): the agent got
    // a blank screen right after sending a report (seen live 2026-12-04).
    const topic = `agent-offers-${session.user.id}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    const channel = supabase
      .channel(topic)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "mission_offers", filter: `agent_id=eq.${session.user.id}` },
        () => load()
      )
      .subscribe();
    return () => {
      supabase.removeChannel(channel);
    };
  }, [session, load]);

  async function toggleAvailability() {
    if (!session || !agent) return;
    setToggling(true);
    const { error } = await supabase
      .from("agents")
      .update({ is_available: !agent.is_available })
      .eq("id", session.user.id);
    if (!error) {
      setAgent({ ...agent, is_available: !agent.is_available });
    }
    setToggling(false);
  }

  // "No session" is no longer checked/redirected here (2026-08-05 logout
  // crash fix — see apps/mobile/app/_layout.tsx's RootNavigator comment
  // for the full explanation). This screen only ever mounts inside the
  // root layout's `Stack.Protected guard={Boolean(session)}` group, which
  // owns ALL session-based mounting exclusively now. Do not reintroduce
  // a per-screen `<Redirect>` for "not logged in" — Tab navigators keep
  // every tab screen mounted in the background, and a Redirect firing
  // from an unfocused Home tab at the same moment as the sign-out
  // transition is what caused the native "child already has a parent"
  // crash in the first place.
  if (loading || !session) {
    // P2i QA fix: was a bare spinner on a blank screen for up to ~6s.
    return (
      <View style={s.container}>
        <ScrollView contentContainerStyle={s.scroll}>
          <CardSkeleton />
          <CardSkeleton />
        </ScrollView>
      </View>
    );
  }

  // The agent's own mission, said by where it stands: one under way
  // ("pe drum", "ai ajuns", "protecție în desfășurare") is the first
  // card on the screen and is called what it is; one accepted and not
  // started yet is the next one, with its day and hour when it has them.
  const missionUnderWay = missionBanner !== null && UNDER_WAY.includes(missionBanner.mission_status);
  const missionService =
    missionBanner && SERVICE_TITLE_KEY[missionBanner.service_key] ? t(SERVICE_TITLE_KEY[missionBanner.service_key]) : null;
  const missionCard = missionBanner ? (
    <Pressable
      style={[s.card, missionUnderWay && s.cardSelected]}
      onPress={() => router.push(`/agent/mission/${missionBanner.mission_id}`)}
    >
      <Text style={s.cardTitle}>{t(missionUnderWay ? "agentApp.missionNow" : "agentApp.missionNext")}</Text>
      <Text style={s.cardDesc}>
        {[
          missionService,
          t(AGENT_MISSION_STATUS_KEY[missionBanner.mission_status] ?? "agentApp.missionStatus.assigned"),
          !missionUnderWay && missionBanner.scheduled_at
            ? t("agentApp.whenAt", {
                day: formatDayLabel(missionBanner.scheduled_at),
                time: formatTime(missionBanner.scheduled_at),
              })
            : null,
        ]
          .filter(Boolean)
          .join(" · ")}
      </Text>
    </Pressable>
  ) : null;

  return (
    <View style={s.container}>
      <ScrollView contentContainerStyle={s.scroll}>
        {/* P2h QA fix: this used to always append agentApp.available
            ("Ești disponibil") regardless of agent.is_available — a
            hardcoded claim in the header that could directly contradict
            the toggle card right below it, which does read the real
            state. Availability now has exactly one displayed source of
            truth (the toggle card); the header is just the logo, the
            same as on the client's Home. */}
        <BrandHeader />

        {agent ? (
          <>
            {/* A mission under way is the first thing on the screen. */}
            {missionCard && missionUnderWay ? missionCard : null}

            <View style={s.card}>
              <Text style={s.cardTitle}>
                {agent.rating ? `★ ${agent.rating}` : "—"} {t("agentApp.rating")} · {missionsCount} {t("agentApp.missions")}
              </Text>
              <Text style={s.cardDesc}>
                {formatMoney(weekEarnings)} lei · {t("agentApp.thisWeek")}
              </Text>
            </View>

            {agent.status !== "active" ? (
              <Text style={s.note}>{t("agentApp.blockedNote")}</Text>
            ) : (
              <Pressable
                // A switch that looks like one: a card with no control on
                // it did not say it could be tapped (agent pass, 2026-12-22).
                accessibilityRole="switch"
                accessibilityLabel={t("agentApp.availabilityLabel")}
                accessibilityState={{ checked: agent.is_available, disabled: toggling }}
                // Both spellings: the web build reads only the aria-* one.
                aria-checked={agent.is_available}
                style={[s.card, local.switchCard, agent.is_available && s.cardSelected]}
                onPress={toggleAvailability}
                disabled={toggling}
              >
                <View style={local.switchTexts}>
                  <Text style={s.cardTitle}>
                    {agent.is_available ? t("agentApp.available") : t("agentApp.unavailable")}
                  </Text>
                  <Text style={s.cardDesc}>
                    {/* "You receive offers" would be untrue while the
                        certificate is not verified. */}
                    {agent.is_available
                      ? t(certificate.state === "missing" ? "agentApp.availableSubNoCertificate" : "agentApp.availableSub")
                      : t("agentApp.unavailableSub")}
                  </Text>
                </View>
                <View style={[local.switchTrack, agent.is_available && local.switchTrackOn]}>
                  <View style={[local.switchKnob, agent.is_available && local.switchKnobOn]} />
                </View>
              </Pressable>
            )}

            {/* Said outright: without it no offer arrives, whatever the
                availability card above says. */}
            {certificate.state === "missing" ? (
              <View style={s.card}>
                <Text style={s.cardTitle}>{t("agentApp.certificateMissingTitle")}</Text>
                <Text style={s.cardDesc}>{t("agentApp.certificateMissingBody")}</Text>
              </View>
            ) : null}

            {expiringDocs ? (
              <View style={s.card}>
                <Text style={s.cardTitle}>{t("agentApp.docExpiry", { days: expiringDocs.days })}</Text>
                <Text style={s.cardDesc}>{t("agentApp.docExpiryBody")}</Text>
              </View>
            ) : null}

            {offerBanner ? (
              <Pressable style={[s.card, s.cardSelected]} onPress={() => router.push(`/agent/offer/${offerBanner.offer_id}`)}>
                <Text style={s.cardTitle}>{t("agentApp.offerTitle")} · {t("agentApp.offerNew")}</Text>
                <Text style={s.cardDesc}>
                  {SERVICE_TITLE_KEY[offerBanner.service_key]
                    ? t(SERVICE_TITLE_KEY[offerBanner.service_key])
                    : offerBanner.service_key}
                </Text>
              </Pressable>
            ) : null}

            {missionCard && !missionUnderWay ? missionCard : null}

            {/* The app cannot read where the agent is: offers then say
                the city alone. One press asks the phone; the answer is
                the agent's. */}
            {agent.status === "active" &&
            agent.is_available &&
            certificate.state !== "missing" &&
            (locationAccess === "permission_denied" || locationAccess === "services_disabled") ? (
              <View style={s.card}>
                <Text style={s.cardTitle}>{t("agentApp.locationForOffersTitle")}</Text>
                <Text style={s.cardDesc}>{t("agentApp.locationForOffersBody")}</Text>
                {locationAsked ? <Text style={s.note}>{t("agentApp.locationForOffersSettingsHint")}</Text> : null}
                <Pressable
                  accessibilityRole="button"
                  style={s.ghostButton}
                  onPress={async () => {
                    await promptEnableLocation(locationAccess);
                    setLocationAccess(await deviceLocationAccess());
                    setLocationAsked(true);
                  }}
                >
                  <Text style={s.ghostButtonText}>{t("agentApp.locationForOffersAllow")}</Text>
                </Pressable>
              </View>
            ) : null}

            {/* An agent who is on and has nothing yet: say what the
                empty screen is waiting for. */}
            {agent.status === "active" &&
            agent.is_available &&
            certificate.state !== "missing" &&
            !offerBanner &&
            !missionCard ? (
              <Text style={s.note}>{t("agentApp.noOfferNow")}</Text>
            ) : null}
          </>
        ) : (
          <Text style={s.note}>{t("agentApp.blockedNote")}</Text>
        )}
      </ScrollView>
    </View>
  );
}

const local = StyleSheet.create({
  switchCard: {
    flexDirection: "row",
    alignItems: "center",
    gap: tokens.spacing[3],
  },
  switchTexts: {
    flex: 1,
    minWidth: 0,
  },
  switchTrack: {
    width: 44,
    height: 26,
    borderRadius: 13,
    padding: 3,
    backgroundColor: tokens.color.semantic.border,
  },
  switchTrackOn: {
    backgroundColor: tokens.color.base.gold,
  },
  switchKnob: {
    width: 20,
    height: 20,
    borderRadius: 10,
    backgroundColor: tokens.color.semantic.textTertiary,
  },
  switchKnobOn: {
    marginLeft: 18,
    backgroundColor: tokens.color.semantic.textOnGold,
  },
});

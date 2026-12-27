import { useCallback, useEffect, useState } from "react";
import { RefreshControl, ScrollView, StyleSheet, View } from "react-native";
import { Redirect, useFocusEffect, useRouter, type Href } from "expo-router";
import { PILOT_CITY } from "@protego/config";
import { bookingServicePath, bookingSituationPath, isNightPricingWindow } from "@protego/domain";
import { CardSkeleton, tokens } from "@protego/ui";
import { supabase } from "../../../lib/supabase";
import { useAuth } from "../../../lib/auth-context";
import { useIdentityStatus } from "../../../lib/identity";
import { ACTIVE_MISSION_STATUSES } from "../../../lib/mission-status";
import { fetchServicePricing, homePrices, type ServicePricing } from "../../../lib/home-prices";
import { HomeView } from "../../../screens/client/HomeView";

/** How long Home waits for the price settings before showing itself without them. */
const PRICES_WAIT_MS = 4000;

/**
 * Client Home (design/HANDOFF.md §5 inventory: "home + 3 servicii +
 * trust bar", PRD §4-6). This file loads the data — profile, mission in
 * progress, the price settings, whether Shield is switched on — and
 * decides where taps go; what the screen LOOKS like is
 * screens/client/HomeView.tsx (design pass C, 2026-12-03; reordered
 * around "Ce ai de făcut?" after the audit of 2026-12-11).
 */
export default function ClientHomeScreen() {
  const router = useRouter();
  const { session } = useAuth();
  const [profile, setProfile] = useState<
    { role: string; verification_level: number; full_name: string | null } | null | undefined
  >(undefined);
  const [refreshing, setRefreshing] = useState(false);
  const [activeMission, setActiveMission] = useState<{ id: string; status: string } | null>(null);
  // Whether the identity photos are waiting for the office or were
  // refused: the card on Home says which, instead of asking again.
  const identity = useIdentityStatus(session?.user.id);
  const refreshIdentity = identity.refresh;
  // undefined: not read yet. The prices on the cards come from these
  // settings and from nowhere else; a card whose service has no usable
  // row is shown without a price.
  const [pricing, setPricing] = useState<ServicePricing | undefined>(undefined);
  const [shieldAvailable, setShieldAvailable] = useState(false);

  const loadActiveMission = useCallback(async () => {
    if (!session) return;
    const { data } = await supabase
      .from("missions")
      .select("id, status")
      .eq("client_id", session.user.id)
      .in("status", ACTIVE_MISSION_STATUSES)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    setActiveMission(data ?? null);
  }, [session]);

  useFocusEffect(
    useCallback(() => {
      loadActiveMission();
    }, [loadActiveMission])
  );

  const loadProfile = useCallback(async () => {
    if (!session) return;
    // A rejected promise here (genuine network failure, not a Postgrest-
    // level error — those resolve with {data: null, error} and were
    // already handled) would otherwise leave `profile` at `undefined`
    // forever, stranding this screen on the loading spinner with no way
    // out. Any failure degrades to "no profile data" instead of hanging.
    await supabase
      .from("profiles")
      .select("role, verification_level, full_name")
      .eq("id", session.user.id)
      .single()
      .then(
        (result) => setProfile(result.data),
        () => setProfile(null)
      );
  }, [session]);

  // Read again each time Home comes back: the client may have just
  // written their name in Profile, or had their identity checked.
  useFocusEffect(
    useCallback(() => {
      loadProfile();
      void refreshIdentity();
    }, [loadProfile, refreshIdentity])
  );

  const loadPricing = useCallback(async () => {
    if (!session) return;
    await fetchServicePricing(PILOT_CITY).then((result) => setPricing(result));
  }, [session]);

  // The same switch the Shield tab reads. Off, or not answered: Home
  // does not point to Shield.
  const loadShield = useCallback(async () => {
    if (!session) return;
    await supabase.rpc("is_shield_public_enabled").then(
      ({ data }) => setShieldAvailable(Boolean(data)),
      () => setShieldAvailable(false)
    );
  }, [session]);

  useEffect(() => {
    loadPricing();
    loadShield();
    // The settings are worth a short wait, not a long one: on a slow
    // connection Home is shown without prices after a few seconds, and
    // they appear when the read comes back.
    const giveUp = setTimeout(() => setPricing((current) => current ?? {}), PRICES_WAIT_MS);
    return () => clearTimeout(giveUp);
  }, [loadPricing, loadShield]);

  // Client-8 fix (2026-08-05): "a 'refresh' gesture at the top of the
  // screen makes the image jump/slide but nothing actually refreshes" —
  // this was the plain ScrollView's default overscroll bounce (no
  // RefreshControl was ever wired anywhere in the app). Wired here for
  // real since Home already has refetchable server data (profile /
  // verification level).
  async function onRefresh() {
    setRefreshing(true);
    await Promise.all([loadProfile(), loadActiveMission(), loadPricing(), loadShield()]);
    setRefreshing(false);
  }

  // "No session" is no longer checked/redirected here (2026-08-05 logout
  // crash fix) — this screen only ever mounts inside the root layout's
  // `Stack.Protected guard={Boolean(session)}` group, which owns ALL
  // session-based mounting/unmounting exclusively now. A per-screen
  // `<Redirect>` here previously raced with the sign-out transition
  // (Tab navigators keep every tab screen mounted in the background, so
  // this Redirect could fire from an unfocused Home at the same moment
  // React Navigation was already mid-transition) and produced a native
  // "child already has a parent" crash. Do not reintroduce that check.
  if (!session) return null;

  // Waiting for the settings too, so the cards do not jump when their
  // prices arrive a moment after the rest. Both reads start together.
  if (profile === undefined || pricing === undefined) {
    // P2i QA fix: a bare spinner on an otherwise blank screen for up to
    // ~6s on a cold tab switch read as broken — these give the loading
    // state a shape instead of nothing.
    return (
      <View style={styles.container}>
        <ScrollView contentContainerStyle={styles.scroll}>
          <CardSkeleton />
          <CardSkeleton />
        </ScrollView>
      </View>
    );
  }

  if (profile?.role === "agent") {
    return <Redirect href="/agent" />;
  }

  const now = new Date();
  const prices = homePrices(pricing, now);

  return (
    <HomeView
      fullName={profile?.full_name ?? null}
      hour={now.getHours()}
      nightTariff={isNightPricingWindow(now)}
      city={PILOT_CITY}
      activeMission={activeMission}
      needsIdentityCheck={Boolean(profile && profile.verification_level < 2)}
      identityPending={identity.state === "pending"}
      identityRejected={identity.state === "rejected"}
      needsName={Boolean(profile && profile.verification_level < 2 && !profile.full_name?.trim())}
      onWriteName={() => router.push("/profile")}
      servicePrices={prices.services}
      situationPrices={prices.situations}
      shieldAvailable={shieldAvailable}
      refreshControl={
        <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={tokens.color.base.gold} />
      }
      onOpenProfile={() => router.push("/profile")}
      onOpenMission={() => {
        if (activeMission) router.push(`/mission/${activeMission.id}`);
      }}
      onVerifyIdentity={() => router.push("/verify-identity")}
      onBookService={(service, forOther) => router.push(bookingServicePath(service, { forOther }) as Href)}
      onBookSituation={(situation, forOther) => router.push(bookingSituationPath(situation, { forOther }) as Href)}
      onOpenShield={() => router.push("/shield")}
    />
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: tokens.color.semantic.surfaceApp,
  },
  scroll: {
    padding: tokens.spacing[6],
    gap: tokens.spacing[4],
    paddingBottom: tokens.spacing[10],
  },
});

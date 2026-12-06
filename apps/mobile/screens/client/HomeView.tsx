import type { ReactElement } from "react";
import { Image, Pressable, ScrollView, StyleSheet, Text, View, type RefreshControlProps } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { Trans, useTranslation } from "react-i18next";
import { BOOKING_SITUATIONS, type BookingSituation, type BookingSituationKey } from "@protego/domain";
import { SectionLabel, ServiceCard, TrustBar, TrustBarStrong, tokens, ui } from "@protego/ui";
import { BrandHeader } from "../../lib/brand-lockup";

export type ServiceKey = "protect_ride" | "escort" | "hourly";

type IoniconName = keyof typeof Ionicons.glyphMap;

// Line icons from the set the app already ships. The design specifies
// Lucide, which needs react-native-svg — a native module, so it waits
// for the next native build; these are the closest outlines until then.
const SERVICE_ICON: Record<ServiceKey, IoniconName> = {
  protect_ride: "car-outline",
  escort: "shield-checkmark-outline",
  hourly: "timer-outline",
};

const wolfMark = require("../../assets/brand/wolf-line-gold.png") as number;

interface HomeViewProps {
  fullName: string | null;
  /** Hour of the day, 0–23 — passed in so the greeting can be shown at any hour. */
  hour: number;
  /** True while the night tariff applies (22:00–06:00, Romanian time). */
  nightTariff?: boolean;
  /** The client's mission in progress, if any; `status` is a `home.status.*` key. */
  activeMission: { status: string } | null;
  /** True until the client has passed identity verification (level 2). */
  needsIdentityCheck: boolean;
  refreshControl?: ReactElement<RefreshControlProps>;
  onOpenProfile: () => void;
  onOpenMission: () => void;
  onVerifyIdentity: () => void;
  onBookService: (service: ServiceKey) => void;
  /** Opens the booking of an existing service with duration and context already picked. */
  onBookSituation: (situation: BookingSituation) => void;
}

const SITUATION_ICON: Record<BookingSituationKey, IoniconName> = {
  atm: "cash-outline",
  stranger: "people-outline",
  club: "musical-notes-outline",
};

function greetingKey(hour: number, hasName: boolean): string {
  const part = hour >= 5 && hour < 11 ? "Morning" : hour >= 11 && hour < 18 ? "Day" : "Evening";
  return `home.greeting${part}${hasName ? "" : "NoName"}`;
}

/**
 * Client Home as designed (design/claude-design-export/ui_kits/client,
 * screen `s-home`): wordmark and avatar, greeting, the three services as
 * whole-card buttons, the trust bar. Pure presentation — the route file
 * loads the data and passes it in, which is also what lets the dev
 * gallery render this screen without an account.
 *
 * Not in the design's Home, but needed by a real account: a mission in
 * progress and a pending identity check. Both are rows in the same card
 * language, placed above the services; neither adds a gold button (the
 * design allows one per screen, and Home has none).
 */
export function HomeView({
  fullName,
  hour,
  nightTariff,
  activeMission,
  needsIdentityCheck,
  refreshControl,
  onOpenProfile,
  onOpenMission,
  onVerifyIdentity,
  onBookService,
  onBookSituation,
}: HomeViewProps) {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const firstName = fullName?.trim().split(/\s+/)[0] ?? null;
  const chevron = <Ionicons name="chevron-forward" size={18} color={tokens.color.base.gold} />;

  const services: { key: ServiceKey; title: string; desc: string }[] = [
    { key: "protect_ride", title: t("home.rideTitle"), desc: t("home.rideDesc") },
    { key: "escort", title: t("home.escortTitle"), desc: t("home.escortDesc") },
    { key: "hourly", title: t("home.hourlyTitle"), desc: t("home.hourlyDesc") },
  ];

  // Not services of their own: each opens the booking of one of the
  // services above with duration and context already picked.
  const situations = BOOKING_SITUATIONS.map((situation) => {
    const serviceTitle = situation.service === "escort" ? t("home.escortTitle") : t("home.rideTitle");
    const name = situation.key === "atm" ? "Atm" : situation.key === "stranger" ? "Stranger" : "Club";
    return {
      situation,
      title: t(`home.situation${name}Title`),
      desc: t(`home.situation${name}Desc`),
      meta:
        situation.durationHours !== null
          ? t("home.situationMeta", {
              service: serviceTitle,
              duration: t("quote.minuteCount", { count: Math.round(situation.durationHours * 60) }),
            })
          : serviceTitle,
    };
  });

  return (
    <View style={styles.container}>
      <ScrollView contentContainerStyle={styles.scroll} refreshControl={refreshControl}>
        <View style={[styles.head, { paddingTop: insets.top + 22 }]}>
          <BrandHeader />
          <Pressable
            style={styles.avatar}
            onPress={onOpenProfile}
            accessibilityRole="button"
            accessibilityLabel={t("tabs.profile")}
          >
            {firstName ? (
              <Text style={styles.avatarInitial}>{firstName.charAt(0).toUpperCase()}</Text>
            ) : (
              <Ionicons name="person-outline" size={17} color={tokens.color.base.gold} />
            )}
          </Pressable>
        </View>

        <View style={styles.hello}>
          <Text style={styles.greeting}>{t(greetingKey(hour, Boolean(firstName)), { name: firstName ?? "" })}</Text>
          <Text style={styles.greetingSub}>{t("home.greetingSub")}</Text>
          {nightTariff ? (
            <View style={styles.night}>
              <Ionicons name="moon-outline" size={14} color={tokens.color.base.goldHi} />
              <Text style={styles.nightText}>{t("home.nightTariff")}</Text>
            </View>
          ) : null}
        </View>

        {activeMission || needsIdentityCheck ? (
          <View style={[styles.pad, styles.stack, styles.attention]}>
            {activeMission ? (
              <ServiceCard
                size="md"
                highlighted
                title={t("home.activeMissionTitle")}
                description={t(`home.status.${activeMission.status}`)}
                icon={<Ionicons name="navigate-outline" size={22} color={tokens.color.base.goldHi} />}
                trailing={chevron}
                onPress={onOpenMission}
              />
            ) : null}
            {needsIdentityCheck ? (
              <ServiceCard
                size="md"
                title={t("idv.title")}
                description={t("home.idvDesc")}
                icon={<Ionicons name="id-card-outline" size={22} color={tokens.color.base.goldHi} />}
                trailing={chevron}
                onPress={onVerifyIdentity}
              />
            ) : null}
          </View>
        ) : null}

        <SectionLabel style={styles.seg}>{t("home.services")}</SectionLabel>
        <View style={[styles.pad, styles.stack]}>
          {services.map((service) => (
            <ServiceCard
              key={service.key}
              title={service.title}
              description={service.desc}
              icon={<Ionicons name={SERVICE_ICON[service.key]} size={26} color={tokens.color.base.goldHi} />}
              trailing={chevron}
              onPress={() => onBookService(service.key)}
            />
          ))}
        </View>

        <SectionLabel style={styles.seg}>{t("home.situations")}</SectionLabel>
        <View style={[styles.pad, styles.stack]}>
          {situations.map(({ situation, title, desc, meta }) => (
            <ServiceCard
              key={situation.key}
              size="md"
              title={title}
              description={`${desc} ${meta}.`}
              icon={<Ionicons name={SITUATION_ICON[situation.key]} size={22} color={tokens.color.base.goldHi} />}
              trailing={chevron}
              onPress={() => onBookSituation(situation)}
            />
          ))}
        </View>

        <View style={[styles.pad, styles.trust]}>
          <TrustBar icon={<Image source={wolfMark} style={styles.wolf} accessibilityIgnoresInvertColors />}>
            <Trans i18nKey="home.trust" components={{ b: <TrustBarStrong /> }} />
          </TrustBar>
        </View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: tokens.color.semantic.surfaceApp,
  },
  scroll: {
    paddingBottom: tokens.spacing[6],
  },
  pad: {
    paddingHorizontal: tokens.spacing.gutter,
  },
  stack: {
    gap: 10,
  },
  head: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: tokens.spacing.gutter,
    paddingBottom: 6,
  },
  avatar: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: tokens.color.semantic.surfaceRaised,
    borderWidth: tokens.border.width,
    borderColor: tokens.color.semantic.border,
  },
  avatarInitial: {
    ...ui(800),
    fontSize: 14,
    color: tokens.color.base.gold,
  },
  hello: {
    paddingHorizontal: tokens.spacing.gutter,
    paddingTop: tokens.spacing[2],
    paddingBottom: tokens.spacing[1],
  },
  greeting: {
    ...ui(800),
    fontSize: tokens.typography.size.h2,
    lineHeight: tokens.typography.size.h2 * tokens.typography.lineHeight.tight,
    color: tokens.color.semantic.textPrimary,
  },
  // The one sign that it is night: the same dark screen, a moon and the
  // tariff in words. The price is on the offer; this only says it early.
  night: {
    flexDirection: "row",
    alignItems: "center",
    alignSelf: "flex-start",
    gap: tokens.spacing[2],
    marginTop: tokens.spacing[3],
    paddingVertical: tokens.spacing[1],
    paddingHorizontal: tokens.spacing[3],
    borderRadius: tokens.radius.pill,
    borderWidth: tokens.border.width,
    borderColor: tokens.color.base.lineGold,
    backgroundColor: tokens.color.semantic.accentSoft,
  },
  nightText: {
    ...ui(600),
    fontSize: 12.5,
    color: tokens.color.base.goldHi,
  },
  greetingSub: {
    ...ui(500),
    fontSize: tokens.typography.size.body,
    color: tokens.color.semantic.textSecondary,
    marginTop: tokens.spacing[1],
  },
  attention: {
    marginTop: 18,
  },
  seg: {
    marginTop: 22,
    marginBottom: 10,
    paddingHorizontal: tokens.spacing.gutter,
  },
  trust: {
    marginTop: 22,
  },
  wolf: {
    width: 30,
    height: 30,
  },
});

import { useState, type ReactElement } from "react";
import { Image, Pressable, ScrollView, StyleSheet, Text, View, type RefreshControlProps } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { Trans, useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import {
  BOOKING_SITUATIONS,
  BOOKING_SITUATIONS_FOR_OTHER,
  formatMoneyShort,
  type BookingSituation,
  type BookingSituationKey,
  type StartingPrice,
} from "@protego/domain";
import { Chip, SectionLabel, ServiceCard, SituationTile, TrustBar, TrustBarStrong, tokens, ui } from "@protego/ui";
import { BrandHeader } from "../../lib/brand-lockup";
import { SERVICE_TITLE_KEY } from "../../lib/enum-labels";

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
  /** The city we work in; shown next to the greeting, and says the area when tapped. */
  city: string;
  /** The client's mission in progress, if any; `status` is a `home.status.*` key. */
  activeMission: { status: string } | null;
  /** True until the client has passed identity verification (level 2). */
  needsIdentityCheck: boolean;
  /** The photos were sent and the office has not decided yet: the card says so instead of asking again. */
  identityPending?: boolean;
  /** The office refused the last photos: the card asks for them again. */
  identityRejected?: boolean;
  /** The account has no name yet and the client may write it: the agent looks for the client by name. */
  needsName?: boolean;
  onWriteName?: () => void;
  /**
   * What each service costs at the least right now, worked out of the
   * settings by the route file. A service left out shows no price: the
   * screen never has a number of its own to fall back on.
   */
  servicePrices?: Partial<Record<ServiceKey, StartingPrice>>;
  /** The same, for each situation (its service at its duration). */
  situationPrices?: Partial<Record<BookingSituationKey, StartingPrice>>;
  /** Shield is switched on here: the row that points to it is shown. */
  shieldAvailable?: boolean;
  refreshControl?: ReactElement<RefreshControlProps>;
  onOpenProfile: () => void;
  onOpenMission: () => void;
  onVerifyIdentity: () => void;
  /** `forOther`: the client said, above the cards, that the booking is for someone dear. */
  onBookService: (service: ServiceKey, forOther: boolean) => void;
  /** Opens the booking of an existing service with what the situation already says picked in advance. */
  onBookSituation: (situation: BookingSituation, forOther: boolean) => void;
  onOpenShield: () => void;
}

const SITUATION_ICON: Record<BookingSituationKey, IoniconName> = {
  club: "musical-notes-outline",
  late: "moon-outline",
  station: "airplane-outline",
  atm: "cash-outline",
  school: "school-outline",
  kindergarten: "happy-outline",
  errand: "medkit-outline",
  stranger: "people-outline",
  event: "calendar-outline",
};

/** The middle of each situation's text keys: home.situation<Name>Title / …Desc. */
const SITUATION_NAME: Record<BookingSituationKey, string> = {
  club: "Club",
  late: "Late",
  station: "Station",
  atm: "Atm",
  school: "School",
  kindergarten: "Kindergarten",
  errand: "Errand",
  stranger: "Stranger",
  event: "Event",
};

function greetingKey(hour: number, hasName: boolean): string {
  const part = hour >= 5 && hour < 11 ? "Morning" : hour >= 11 && hour < 18 ? "Day" : "Evening";
  return `home.greeting${part}${hasName ? "" : "NoName"}`;
}

/** "30 de minute", "1 oră", "2 ore": whole hours are said as hours. */
function durationText(t: TFunction, minutes: number): string {
  return minutes % 60 === 0
    ? t("quote.hourCount", { count: minutes / 60 })
    : t("quote.minuteCount", { count: minutes });
}

/** A service card says what the amount pays for: "99 lei la 30 de minute"; with no time, "de la 79 lei". */
function servicePriceText(t: TFunction, price: StartingPrice | undefined): string | undefined {
  if (!price) return undefined;
  const amount = formatMoneyShort(price.amount);
  return price.minutes === null
    ? t("home.priceFrom", { price: amount })
    : t("home.priceFor", { price: amount, duration: durationText(t, price.minutes) });
}

/**
 * Client Home. It starts from what the person has to do, not from the
 * names of the services (audit of 2026-12-11, proposals S1–S2, A1–A5):
 * wordmark and avatar; the greeting with the city; "Ce ai de făcut?",
 * for whom ("Pentru mine" / "Pentru cineva drag", which then holds for
 * any card tapped) and the situations, two to a row, at least one for
 * every service; one row about Shield; then "Toate serviciile", the
 * three services as whole-card buttons with their starting price; the
 * trust bar. The design's `s-home` screen
 * (design/claude-design-export/ui_kits/client) is where the card
 * language comes from; the order is ours. Presentation only — the route
 * file loads the data and passes it in, which is also what lets the dev
 * gallery render this screen without an account.
 *
 * Needed by a real account: a mission in progress and a pending
 * identity check. Both are rows in the same card language, placed above
 * everything else; neither adds a gold button (the design allows one
 * per screen, and Home has none).
 */
export function HomeView({
  fullName,
  hour,
  nightTariff,
  city,
  activeMission,
  needsIdentityCheck,
  identityPending = false,
  identityRejected = false,
  needsName = false,
  onWriteName,
  servicePrices,
  situationPrices,
  shieldAvailable,
  refreshControl,
  onOpenProfile,
  onOpenMission,
  onVerifyIdentity,
  onBookService,
  onBookSituation,
  onOpenShield,
}: HomeViewProps) {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const [cityOpen, setCityOpen] = useState(false);
  // For whom the next booking is. Asked once, here, so it works for
  // every service; the booking itself then asks who the person is.
  const [forOther, setForOther] = useState(false);
  const firstName = fullName?.trim().split(/\s+/)[0] ?? null;
  const chevron = <Ionicons name="chevron-forward" size={18} color={tokens.color.base.gold} />;

  const services: { key: ServiceKey; title: string; desc: string }[] = [
    { key: "protect_ride", title: t("home.rideTitle"), desc: t("home.rideDesc") },
    { key: "escort", title: t("home.escortTitle"), desc: t("home.escortDesc") },
    { key: "hourly", title: t("home.hourlyTitle"), desc: t("home.hourlyDesc") },
  ];

  // Not services of their own: each opens the booking of one of the
  // services below with what it already says picked in advance. For
  // someone dear the list is its own, said about that person.
  const textKey = forOther ? "home.other" : "home.situation";
  const situations = (forOther ? BOOKING_SITUATIONS_FOR_OTHER : BOOKING_SITUATIONS).map((situation) => {
    const serviceTitle = t(SERVICE_TITLE_KEY[situation.service] ?? "");
    const name = SITUATION_NAME[situation.key];
    const price = situationPrices?.[situation.key];
    return {
      situation,
      title: t(`${textKey}${name}Title`),
      desc: t(`${textKey}${name}Desc`),
      meta:
        situation.key === "school"
          ? // The PROTEGO cars have no child seat: said on the card, before the booking.
            t("home.otherSchoolMeta", { service: serviceTitle })
          : situation.ownVehicle
            ? // The agent drives the family's car, where the child's seat already is.
              t("home.ownVehicleMeta", { service: serviceTitle })
            : situation.accompanyInside
              ? // A ride there with the agent coming in: said on the card, the price includes it.
                t("home.accompanyInsideMeta", { service: serviceTitle })
            : situation.durationHours !== null
              ? t("home.situationMeta", {
                  service: serviceTitle,
                  duration: durationText(t, Math.round(situation.durationHours * 60)),
                })
              : serviceTitle,
      // Always "from": a vehicle, a second agent or a longer route add to it.
      price: price ? t("home.priceFrom", { price: formatMoneyShort(price.amount) }) : undefined,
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
          <View style={styles.helloRow}>
            <Text style={styles.greeting}>{t(greetingKey(hour, Boolean(firstName)), { name: firstName ?? "" })}</Text>
            <Pressable
              style={[styles.city, cityOpen ? styles.cityOpen : null]}
              onPress={() => setCityOpen((open) => !open)}
              accessibilityRole="button"
              accessibilityLabel={t("home.cityLabel", { city })}
              // Both spellings: the web build reads only the aria-* one.
              accessibilityState={{ expanded: cityOpen }}
              aria-expanded={cityOpen}
            >
              <Ionicons name="location-outline" size={14} color={tokens.color.base.goldHi} />
              <Text style={styles.cityText}>{city}</Text>
            </Pressable>
          </View>
          {cityOpen ? <Text style={styles.cityNote}>{t("home.cityNote", { city })}</Text> : null}
          {nightTariff ? (
            <View style={styles.night}>
              <Ionicons name="moon-outline" size={14} color={tokens.color.base.goldHi} />
              <Text style={styles.nightText}>{t("home.nightTariff")}</Text>
            </View>
          ) : null}
        </View>

        {activeMission || needsIdentityCheck || needsName ? (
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
            {needsName ? (
              <ServiceCard
                size="md"
                title={t("home.nameTitle")}
                description={t("home.nameDesc")}
                icon={<Ionicons name="person-outline" size={22} color={tokens.color.base.goldHi} />}
                trailing={chevron}
                onPress={onWriteName}
              />
            ) : null}
            {needsIdentityCheck ? (
              <ServiceCard
                size="md"
                title={t("idv.title")}
                description={t(
                  identityPending ? "home.idvPendingDesc" : identityRejected ? "home.idvRejectedDesc" : "home.idvDesc"
                )}
                icon={<Ionicons name="id-card-outline" size={22} color={tokens.color.base.goldHi} />}
                trailing={chevron}
                onPress={onVerifyIdentity}
              />
            ) : null}
          </View>
        ) : null}

        <Text style={styles.question} accessibilityRole="header">
          {t(forOther ? "home.questionOther" : "home.question")}
        </Text>
        <View style={[styles.pad, styles.forWhom]}>
          <Chip label={t("home.forMe")} selected={!forOther} onPress={() => setForOther(false)} />
          <Chip label={t("home.forSomeone")} selected={forOther} onPress={() => setForOther(true)} />
        </View>
        {forOther ? <Text style={styles.forWhomNote}>{t("home.forSomeoneNote")}</Text> : null}
        <View style={[styles.pad, styles.grid]}>
          {situations.map(({ situation, title, desc, meta, price }) => (
            <SituationTile
              key={situation.key}
              title={title}
              description={desc}
              meta={meta}
              price={price}
              icon={<Ionicons name={SITUATION_ICON[situation.key]} size={20} color={tokens.color.base.goldHi} />}
              onPress={() => onBookSituation(situation, forOther)}
            />
          ))}
        </View>

        {shieldAvailable ? (
          <View style={[styles.pad, styles.shield]}>
            <ServiceCard
              size="md"
              title={t("home.shieldTitle")}
              description={t("home.shieldDesc")}
              icon={<Ionicons name="shield-half-outline" size={22} color={tokens.color.base.goldHi} />}
              trailing={chevron}
              onPress={onOpenShield}
            />
          </View>
        ) : null}

        <SectionLabel style={styles.seg}>{t("home.allServices")}</SectionLabel>
        <View style={[styles.pad, styles.stack]}>
          {services.map((service) => (
            <ServiceCard
              key={service.key}
              title={service.title}
              description={service.desc}
              note={servicePriceText(t, servicePrices?.[service.key])}
              icon={<Ionicons name={SERVICE_ICON[service.key]} size={26} color={tokens.color.base.goldHi} />}
              trailing={chevron}
              onPress={() => onBookService(service.key, forOther)}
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
  // Two tiles to a row; the tile sets its own share of the width.
  grid: {
    flexDirection: "row",
    flexWrap: "wrap",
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
  helloRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: tokens.spacing[3],
  },
  greeting: {
    ...ui(800),
    flex: 1,
    minWidth: 0,
    fontSize: tokens.typography.size.h2,
    lineHeight: tokens.typography.size.h2 * tokens.typography.lineHeight.tight,
    color: tokens.color.semantic.textPrimary,
  },
  // Where we work, said next to the greeting. A button: tapped, it
  // says the area in a sentence, right under the greeting.
  city: {
    flexDirection: "row",
    alignItems: "center",
    gap: tokens.spacing[1],
    paddingVertical: 6,
    paddingHorizontal: tokens.spacing[3],
    borderRadius: tokens.radius.pill,
    borderWidth: tokens.border.width,
    borderColor: tokens.color.semantic.border,
    backgroundColor: tokens.color.semantic.surfaceRaised,
  },
  cityOpen: {
    borderColor: tokens.color.base.lineGold,
  },
  cityText: {
    ...ui(700),
    fontSize: 12.5,
    color: tokens.color.semantic.textPrimary,
  },
  cityNote: {
    ...ui(500),
    fontSize: tokens.typography.size.small,
    lineHeight: tokens.typography.size.small * tokens.typography.lineHeight.body,
    color: tokens.color.semantic.textSecondary,
    marginTop: tokens.spacing[2],
  },
  // The one sign that it is night: the same dark screen, a moon and the
  // tariff in words. The prices on the cards are already the night ones.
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
  attention: {
    marginTop: 18,
  },
  // The question the screen is built around. Bigger than a section
  // label, smaller than the greeting.
  question: {
    ...ui(700),
    fontSize: tokens.typography.size.title,
    color: tokens.color.semantic.textPrimary,
    marginTop: 20,
    marginBottom: 10,
    paddingHorizontal: tokens.spacing.gutter,
  },
  forWhom: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: tokens.spacing[2],
    marginBottom: 12,
  },
  forWhomNote: {
    ...ui(500),
    fontSize: tokens.typography.size.small,
    lineHeight: tokens.typography.size.small * tokens.typography.lineHeight.body,
    color: tokens.color.semantic.textSecondary,
    paddingHorizontal: tokens.spacing.gutter,
    marginTop: -4,
    marginBottom: 12,
  },
  shield: {
    marginTop: 10,
  },
  seg: {
    marginTop: 24,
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

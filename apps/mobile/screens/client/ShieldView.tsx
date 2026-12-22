import { ScrollView, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { useTranslation } from "react-i18next";
import { Badge, Banner, Button, Disclaimer112, SOSButton, SectionLabel, ServiceCard, tokens, ui } from "@protego/ui";
import { BrandHeader } from "../../lib/brand-lockup";

export type ShieldTool = "walk-with-me" | "circle" | "fake-call";

type IoniconName = keyof typeof Ionicons.glyphMap;

const TOOLS: { key: ShieldTool; title: string; desc: string; icon: IoniconName }[] = [
  { key: "walk-with-me", title: "shield.wwmTitle", desc: "shield.wwmDesc", icon: "walk-outline" },
  { key: "circle", title: "shield.circleTitle", desc: "shield.circleDesc", icon: "people-outline" },
  { key: "fake-call", title: "shield.fakeTitle", desc: "shield.fakeDesc", icon: "call-outline" },
];

interface ShieldViewProps {
  /** Whether Shield is switched on for this account; null while that is being checked. */
  enabled: boolean | null;
  /** The finger is down and the 3-second hold is counting. */
  holding: boolean;
  /** Seconds left in the hold, 3 → 1. */
  countdown: number;
  /** The hold completed and the alert is being sent. */
  triggering: boolean;
  /** The phone's place cannot be read now: an alert would go without it. */
  locationOff: boolean;
  onEnableLocation: () => void;
  onHoldStart: () => void;
  onHoldEnd: () => void;
  onOpenTool: (tool: ShieldTool) => void;
}

/**
 * The Shield tab as designed (ui_kits/client, screen `s-shield`):
 * wordmark and the "Shield · gratuit" badge, the large SOS trigger, the
 * 112 disclaimer (never omissible next to an SOS trigger — HANDOFF §1),
 * then the three tools. Pure presentation; the hold timer and the alert
 * itself live in the route file.
 */
export function ShieldView({
  enabled,
  holding,
  countdown,
  triggering,
  locationOff,
  onEnableLocation,
  onHoldStart,
  onHoldEnd,
  onOpenTool,
}: ShieldViewProps) {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const chevron = <Ionicons name="chevron-forward" size={18} color={tokens.color.base.gold} />;

  return (
    <View style={styles.container}>
      <ScrollView contentContainerStyle={styles.scroll}>
        <View style={[styles.head, { paddingTop: insets.top + 22 }]}>
          <BrandHeader />
          <Badge tone="gold" label={t("shield.badge")} />
        </View>

        <View style={styles.center}>
          <SOSButton
            size="lg"
            sublabel={holding ? t("shield.sosRelease", { n: countdown }) : t("shield.sosHold")}
            holding={holding}
            loading={triggering}
            disabled={enabled === false}
            onPressIn={onHoldStart}
            onPressOut={onHoldEnd}
            accessibilityLabel={`SOS — ${t("shield.sosHold")}`}
          />
          <Text style={styles.note}>{t("shield.sosNote")}</Text>
          {locationOff && enabled !== false ? (
            <View style={styles.locationOff}>
              <Text style={styles.note}>{t("shield.locationOff")}</Text>
              <Button label={t("shield.locationOn")} variant="ghost" size="sm" onPress={onEnableLocation} />
            </View>
          ) : null}
        </View>

        <View style={styles.pad}>
          {enabled === false ? (
            <View style={styles.gate}>
              <Banner tone="warn">{t("shield.gateNotice")}</Banner>
            </View>
          ) : null}

          <Disclaimer112
            text={t("legal.not112")}
            strong={t("legal.not112Short")}
            icon={<Ionicons name="call-outline" size={18} color={tokens.color.semantic.textSecondary} />}
          />

          <SectionLabel style={styles.seg}>{t("shield.tools")}</SectionLabel>
          <View style={styles.stack}>
            {TOOLS.map((tool) => (
              <ServiceCard
                key={tool.key}
                size="md"
                title={t(tool.title)}
                description={t(tool.desc)}
                icon={<Ionicons name={tool.icon} size={22} color={tokens.color.base.goldHi} />}
                trailing={chevron}
                onPress={() => onOpenTool(tool.key)}
              />
            ))}
          </View>
        </View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  locationOff: {
    alignItems: "center",
    gap: tokens.spacing[2],
  },
  container: {
    flex: 1,
    backgroundColor: tokens.color.semantic.surfaceApp,
  },
  scroll: {
    paddingBottom: tokens.spacing[6],
  },
  pad: {
    paddingHorizontal: tokens.spacing.gutter,
    marginTop: 18,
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
  center: {
    alignItems: "center",
    paddingTop: 26,
    gap: 14,
  },
  note: {
    ...ui(400),
    maxWidth: 280,
    textAlign: "center",
    fontSize: 12.5,
    lineHeight: 12.5 * tokens.typography.lineHeight.note,
    color: tokens.color.semantic.textTertiary,
  },
  gate: {
    marginBottom: 10,
  },
  seg: {
    marginTop: 22,
    marginBottom: 10,
  },
});

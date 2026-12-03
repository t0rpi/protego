import { StyleSheet, Text, View } from "react-native";
import { tokens } from "../tokens";
import { ui } from "../typography";

export type BadgeTone = "gold" | "ok" | "warn" | "danger" | "neutral";

interface BadgeProps {
  label: string;
  tone?: BadgeTone;
  check?: boolean;
}

const TONE: Record<BadgeTone, { fg: string; bg: string; border: string }> = {
  gold: { fg: tokens.color.base.goldHi, bg: tokens.color.semantic.accentSoft, border: tokens.color.base.lineGold },
  ok: { fg: tokens.color.base.ok, bg: tokens.color.base.okDim, border: "rgba(76,175,125,0.3)" },
  warn: { fg: tokens.color.base.warn, bg: tokens.color.base.warnDim, border: "rgba(222,139,63,0.3)" },
  danger: { fg: tokens.color.base.danger, bg: tokens.color.base.dangerDim, border: "rgba(229,72,77,0.3)" },
  neutral: { fg: tokens.color.semantic.textSecondary, bg: tokens.color.semantic.surfaceRaised, border: tokens.color.semantic.border },
};

/** design/HANDOFF.md §3 Badge (`.pg-badge`) — agent credentials = gold
 * with a check; documents = ok/warn/danger. */
export function Badge({ label, tone = "neutral", check }: BadgeProps) {
  const colors = TONE[tone];
  return (
    <View style={[styles.badge, { backgroundColor: colors.bg, borderColor: colors.border }]}>
      <Text style={[styles.label, { color: colors.fg }]}>
        {check ? "✓ " : ""}
        {label}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  badge: {
    borderRadius: tokens.radius.pill,
    borderWidth: tokens.border.width,
    paddingVertical: tokens.spacing[1],
    paddingHorizontal: 9,
    alignSelf: "flex-start",
  },
  label: {
    ...ui(700),
    fontSize: tokens.typography.size.micro,
  },
});

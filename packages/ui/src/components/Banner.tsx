import type { ReactNode } from "react";
import { StyleSheet, Text, View } from "react-native";
import { tokens } from "../tokens";
import { ui } from "../typography";

export type BannerTone = "info" | "error" | "success" | "warn" | "review";

interface BannerProps {
  tone?: BannerTone;
  title?: string;
  children: string;
  icon?: ReactNode;
}

const TONE: Record<BannerTone, { border: string; bg: string }> = {
  info: { border: tokens.color.semantic.border, bg: tokens.color.semantic.surfaceCard },
  error: { border: "rgba(229,72,77,0.4)", bg: tokens.color.base.dangerDim },
  success: { border: "rgba(76,175,125,0.4)", bg: tokens.color.base.okDim },
  warn: { border: "rgba(222,139,63,0.4)", bg: tokens.color.base.warnDim },
  // "În verificare" (high-risk missions): calm gold, NEVER the error tone.
  review: { border: tokens.color.semantic.borderGold, bg: tokens.color.semantic.accentSoft },
};

/** design/HANDOFF.md §3 Banner (`.pg-banner`) — an inline message that
 * stays on the screen (errors with a way out, success, warnings, and
 * `review`, the only representation of a high-risk mission). */
export function Banner({ tone = "info", title, children, icon }: BannerProps) {
  const colors = TONE[tone];
  return (
    <View
      style={[styles.banner, { borderColor: colors.border, backgroundColor: colors.bg }]}
      accessibilityRole={tone === "error" ? "alert" : "text"}
    >
      {icon}
      <View style={styles.body}>
        {title ? <Text style={styles.title}>{title}</Text> : null}
        <Text style={styles.text}>{children}</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  banner: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: tokens.spacing[3],
    paddingVertical: 14,
    paddingHorizontal: tokens.spacing[4],
    borderRadius: tokens.radius.md,
    borderWidth: tokens.border.width,
  },
  body: {
    flex: 1,
    gap: 2,
  },
  title: {
    ...ui(700),
    fontSize: tokens.typography.size.small,
    color: tokens.color.semantic.textPrimary,
  },
  text: {
    ...ui(400),
    fontSize: tokens.typography.size.caption,
    lineHeight: tokens.typography.size.caption * tokens.typography.lineHeight.body,
    color: tokens.color.semantic.textSecondary,
  },
});

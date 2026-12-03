import type { ReactNode } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { tokens } from "../tokens";
import { ui } from "../typography";

interface BackButtonProps {
  onPress: () => void;
  /** Spoken name, e.g. common.back. */
  label: string;
  /** A left chevron, 18px, steel. */
  children: ReactNode;
}

/** design/HANDOFF.md §3 BackButton (`.pg-iconbtn`) — 38px, radius 12. */
export function BackButton({ onPress, label, children }: BackButtonProps) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      hitSlop={6}
      style={({ pressed }: { pressed: boolean }) => [styles.iconButton, pressed ? styles.iconButtonPressed : null]}
    >
      {children}
    </Pressable>
  );
}

interface TopBarProps {
  title: string;
  /** Usually a <BackButton>. */
  leading?: ReactNode;
  /** Right-aligned extra, e.g. a status badge. */
  trailing?: ReactNode;
  /** Top safe-area inset, added above the bar's own 18px. */
  topInset?: number;
}

/** design/HANDOFF.md §3 TopBar (`.pg-topbar`) — back button and a 17px title. */
export function TopBar({ title, leading, trailing, topInset = 0 }: TopBarProps) {
  return (
    <View style={[styles.bar, { paddingTop: topInset + 18 }]}>
      {leading}
      <Text style={styles.title} numberOfLines={1} accessibilityRole="header">
        {title}
      </Text>
      {trailing}
    </View>
  );
}

interface StepperProps {
  /** How many segments — 10 for the booking flow. */
  steps: number;
  /** 1-based; this segment and the ones before it are gold. */
  current: number;
}

/** design/HANDOFF.md §3 Stepper (`.pg-stepper`) — thin segments, one per step. */
export function Stepper({ steps, current }: StepperProps) {
  return (
    <View
      style={styles.stepper}
      accessibilityRole="progressbar"
      accessibilityValue={{ min: 1, max: steps, now: current }}
    >
      {Array.from({ length: steps }, (_, index) => (
        <View key={index} style={[styles.segment, index < current ? styles.segmentOn : null]} />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    flexDirection: "row",
    alignItems: "center",
    gap: tokens.spacing[3],
    paddingHorizontal: tokens.spacing.gutter,
    paddingBottom: 10,
  },
  title: {
    ...ui(700),
    flex: 1,
    fontSize: tokens.typography.size.title,
    letterSpacing: 0.2,
    color: tokens.color.semantic.textPrimary,
  },
  iconButton: {
    width: 38,
    height: 38,
    borderRadius: tokens.radius.sm,
    borderWidth: tokens.border.width,
    borderColor: tokens.color.semantic.border,
    backgroundColor: tokens.color.semantic.surfaceCard,
    alignItems: "center",
    justifyContent: "center",
  },
  iconButtonPressed: {
    borderColor: tokens.color.base.gold,
  },
  stepper: {
    flexDirection: "row",
    gap: 6,
    paddingHorizontal: tokens.spacing.gutter,
    paddingTop: 6,
    paddingBottom: 14,
  },
  segment: {
    flex: 1,
    height: 3,
    borderRadius: 2,
    backgroundColor: tokens.color.semantic.border,
  },
  segmentOn: {
    backgroundColor: tokens.color.base.gold,
  },
});

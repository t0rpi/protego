import { Pressable, StyleSheet, Text } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { tokens, ui } from "@protego/ui";

type IoniconName = keyof typeof Ionicons.glyphMap;

interface BookingSummaryLabelProps {
  icon: IoniconName;
  /** What is chosen now, in a few words: "Acum", "Doar eu". */
  text: string;
  /** What tapping it lets the client change, for screen readers: "Când", "Pentru cine". */
  accessibilityLabel: string;
  /** Its choices are shown right under the row of labels. */
  open: boolean;
  /** Something here still has to be chosen before the booking can go on. */
  needsChoice?: boolean;
  onPress: () => void;
}

/**
 * One of the two labels under the addresses of a booking: when, and for
 * whom (audit of 2026-12-11, proposals B4, C1, D1). Each says what is
 * chosen now and is right for most bookings as it stands; tapping it
 * opens the same choices that used to be a screen of their own.
 */
export function BookingSummaryLabel({
  icon,
  text,
  accessibilityLabel,
  open,
  needsChoice,
  onPress,
}: BookingSummaryLabelProps) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${accessibilityLabel}: ${text}`}
      // Both spellings: the web build reads only the aria-* one.
      accessibilityState={{ expanded: open }}
      aria-expanded={open}
      onPress={onPress}
      style={[styles.label, open || needsChoice ? styles.labelActive : null]}
    >
      <Ionicons name={icon} size={16} color={tokens.color.base.goldHi} />
      <Text style={styles.text} numberOfLines={1}>
        {text}
      </Text>
      <Ionicons
        name={open ? "chevron-up" : "chevron-down"}
        size={14}
        color={tokens.color.semantic.textTertiary}
      />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  label: {
    flexDirection: "row",
    alignItems: "center",
    gap: tokens.spacing[2],
    minHeight: tokens.spacing.tapMin,
    maxWidth: "100%",
    paddingHorizontal: tokens.spacing[3],
    borderRadius: tokens.radius.pill,
    borderWidth: tokens.border.width,
    borderColor: tokens.color.semantic.border,
    backgroundColor: tokens.color.semantic.surfaceCard,
  },
  labelActive: {
    borderColor: tokens.color.base.gold,
  },
  text: {
    ...ui(700),
    flexShrink: 1,
    fontSize: tokens.typography.size.small,
    color: tokens.color.semantic.textPrimary,
  },
});

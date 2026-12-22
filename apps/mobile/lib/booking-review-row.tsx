import { Pressable, StyleSheet, Text, View } from "react-native";
import { tokens, ui } from "@protego/ui";

interface BookingReviewRowProps {
  /** What the row is about: "De la", "Când". */
  label: string;
  /** What was chosen. */
  value: string;
  /** A smaller line under it: the staircase and intercom of an address. */
  note?: string | null;
  /** "Modifică"; left out, the row cannot be changed from here. */
  changeLabel?: string;
  onChange?: () => void;
  last?: boolean;
}

/**
 * One line of the review screen ("Verifică și blochează", audit of
 * 2026-12-11, proposal G1): something the client chose on the way, said
 * back to them, with a way to go and change it.
 */
export function BookingReviewRow({ label, value, note, changeLabel, onChange, last }: BookingReviewRowProps) {
  return (
    <View style={[styles.row, last ? null : styles.divider]}>
      <View style={styles.text}>
        <Text style={styles.label}>{label}</Text>
        <Text style={styles.value} numberOfLines={2}>
          {value}
        </Text>
        {note ? (
          <Text style={styles.note} numberOfLines={2}>
            {note}
          </Text>
        ) : null}
      </View>
      {onChange && changeLabel ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${changeLabel}: ${label}`}
          onPress={onChange}
          hitSlop={8}
          style={styles.change}
        >
          <Text style={styles.changeText}>{changeLabel}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: tokens.spacing[3],
    paddingVertical: tokens.spacing[3],
  },
  divider: {
    borderBottomWidth: tokens.border.width,
    borderBottomColor: tokens.color.semantic.border,
  },
  text: {
    flex: 1,
    gap: 2,
  },
  label: {
    ...ui(600),
    fontSize: tokens.typography.size.caption,
    color: tokens.color.semantic.textTertiary,
  },
  value: {
    ...ui(600),
    fontSize: tokens.typography.size.small,
    color: tokens.color.semantic.textPrimary,
  },
  note: {
    ...ui(500),
    fontSize: tokens.typography.size.caption,
    color: tokens.color.semantic.textSecondary,
  },
  change: {
    minHeight: 36,
    justifyContent: "center",
  },
  changeText: {
    ...ui(700),
    fontSize: tokens.typography.size.caption,
    color: tokens.color.base.goldHi,
  },
});

import type { ReactNode } from "react";
import { StyleSheet, Text, View, type StyleProp, type ViewStyle } from "react-native";
import { tokens } from "../tokens";
import { ui } from "../typography";

interface CardProps {
  children: ReactNode;
  selected?: boolean;
  style?: StyleProp<ViewStyle>;
}

/** design/HANDOFF.md §3 Card (`.pg-card`) — the generic surface.
 * `selected` = gold border + gold-tinted fill. */
export function Card({ children, selected, style }: CardProps) {
  return <View style={[styles.card, selected ? styles.cardSelected : null, style]}>{children}</View>;
}

interface RowLineProps {
  label: string;
  value: string;
  /** The total line: label and value both heavy. */
  strong?: boolean;
  gold?: boolean;
  /** The last row of a list drops its divider (CSS `:last-child` in the design). */
  last?: boolean;
}

/** design/HANDOFF.md §3 RowLine (`.pg-rowline`) — rows separated by a
 * hairline, label left in steel, value right. Price breakdowns are
 * ALWAYS a RowLine list, never an opaque total (business-rules.md §2). */
export function RowLine({ label, value, strong, gold, last }: RowLineProps) {
  return (
    <View style={[styles.row, last ? styles.rowLast : null]}>
      <Text style={[styles.rowLabel, strong ? styles.rowLabelStrong : null]}>{label}</Text>
      <Text style={[styles.rowValue, strong ? styles.rowValueStrong : null, gold ? styles.rowValueGold : null]}>
        {value}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: tokens.color.semantic.surfaceCard,
    borderRadius: tokens.radius.lg,
    borderWidth: tokens.border.width,
    borderColor: tokens.color.semantic.border,
    padding: tokens.spacing[4],
    gap: tokens.spacing[2],
  },
  cardSelected: {
    borderColor: tokens.color.base.gold,
    backgroundColor: tokens.color.semantic.accentSoft,
  },
  row: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    gap: tokens.spacing[3],
    paddingVertical: 11,
    borderBottomWidth: tokens.border.width,
    borderBottomColor: tokens.color.semantic.border,
  },
  rowLast: {
    borderBottomWidth: 0,
  },
  rowLabel: {
    ...ui(400),
    flexShrink: 1,
    color: tokens.color.semantic.textSecondary,
    fontSize: 14.5,
  },
  rowLabelStrong: {
    ...ui(800),
    color: tokens.color.semantic.textPrimary,
  },
  rowValue: {
    ...ui(500),
    color: tokens.color.semantic.textPrimary,
    fontSize: 14.5,
    textAlign: "right",
  },
  rowValueStrong: {
    ...ui(800),
  },
  rowValueGold: {
    color: tokens.color.base.goldHi,
  },
});

import { Pressable, StyleSheet, Text } from "react-native";
import { tokens } from "../tokens";
import { ui } from "../typography";

interface ChipProps {
  label: string;
  selected?: boolean;
  disabled?: boolean;
  onPress?: () => void;
}

/** design/HANDOFF.md §3 Chip (`.pg-chip`) — default / selected (gold
 * border + gold-tinted fill) / disabled. */
export function Chip({ label, selected, disabled, onPress }: ChipProps) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: Boolean(selected), disabled: Boolean(disabled) }}
      // The web build reads only the aria-* spelling; without it a
      // chosen chip is told apart by its colour alone.
      aria-pressed={Boolean(selected)}
      onPress={disabled ? undefined : onPress}
      style={[styles.chip, selected ? styles.chipSelected : null, disabled ? styles.chipDisabled : null]}
    >
      <Text style={[styles.label, selected ? styles.labelSelected : null]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  chip: {
    minHeight: 40,
    borderRadius: tokens.radius.pill,
    borderWidth: tokens.border.width,
    borderColor: tokens.color.semantic.border,
    backgroundColor: tokens.color.semantic.surfaceCard,
    paddingHorizontal: 14,
    alignItems: "center",
    justifyContent: "center",
  },
  chipSelected: {
    borderColor: tokens.color.base.gold,
    backgroundColor: tokens.color.semantic.accentSoft,
  },
  chipDisabled: {
    opacity: 0.35,
  },
  label: {
    ...ui(600),
    color: tokens.color.semantic.textSecondary,
    fontSize: tokens.typography.size.small,
  },
  labelSelected: {
    color: tokens.color.base.goldHi,
  },
});

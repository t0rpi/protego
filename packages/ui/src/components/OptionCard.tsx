import { Pressable, StyleSheet, Text, View } from "react-native";
import { tokens } from "../tokens";
import { ui } from "../typography";

interface OptionCardProps {
  title: string;
  description?: string;
  /** Right-aligned gold text: a price difference, "inclus", "implicit". */
  price?: string;
  selected?: boolean;
  disabled?: boolean;
  onPress?: () => void;
}

/** design/HANDOFF.md §3 OptionCard (`.pg-opt`) — a radio card: mobility,
 * payment method, protected person. Selected = gold border + gold-tinted
 * fill, never a thicker border. */
export function OptionCard({ title, description, price, selected, disabled, onPress }: OptionCardProps) {
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityState={{ selected: Boolean(selected), disabled: Boolean(disabled) }}
      disabled={disabled}
      onPress={onPress}
      style={[styles.card, selected ? styles.cardSelected : null, disabled ? styles.cardDisabled : null]}
    >
      <View style={styles.text}>
        <Text style={styles.title}>{title}</Text>
        {description ? <Text style={styles.description}>{description}</Text> : null}
      </View>
      {price ? <Text style={styles.price}>{price}</Text> : null}
    </Pressable>
  );
}

interface CounterProps {
  value: number;
  min?: number;
  max?: number;
  onChange: (value: number) => void;
  /** How much one press changes the value (5 for minutes). */
  step?: number;
  /** How the value is shown, e.g. (n) => `${n} min`. */
  formatValue?: (value: number) => string;
  decrementLabel: string;
  incrementLabel: string;
}

/** design/HANDOFF.md §3 Counter (`.pg-counter`) — 46px buttons, a large
 * value; a button at its bound is dimmed and inert. */
export function Counter({ value, min = 1, max = 99, onChange, step = 1, formatValue, decrementLabel, incrementLabel }: CounterProps) {
  const atMin = value <= min;
  const atMax = value >= max;
  return (
    <View style={styles.counter} accessibilityRole="adjustable" accessibilityValue={{ min, max, now: value }}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={decrementLabel}
        disabled={atMin}
        onPress={() => onChange(Math.max(min, value - step))}
        style={[styles.counterButton, atMin ? styles.counterButtonDisabled : null]}
      >
        <Text style={styles.counterSign}>−</Text>
      </Pressable>
      <Text style={styles.counterValue}>{formatValue ? formatValue(value) : value}</Text>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={incrementLabel}
        disabled={atMax}
        onPress={() => onChange(Math.min(max, value + step))}
        style={[styles.counterButton, atMax ? styles.counterButtonDisabled : null]}
      >
        <Text style={styles.counterSign}>+</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    flexDirection: "row",
    alignItems: "center",
    gap: 14,
    paddingVertical: 15,
    paddingHorizontal: tokens.spacing[4],
    borderWidth: tokens.border.width,
    borderColor: tokens.color.semantic.border,
    borderRadius: tokens.radius.md,
    backgroundColor: tokens.color.semantic.surfaceCard,
  },
  cardSelected: {
    borderColor: tokens.color.base.gold,
    backgroundColor: tokens.color.semantic.accentSoft,
  },
  cardDisabled: {
    opacity: 0.35,
  },
  text: {
    flex: 1,
    minWidth: 0,
  },
  title: {
    ...ui(700),
    fontSize: tokens.typography.size.body,
    color: tokens.color.semantic.textPrimary,
  },
  description: {
    ...ui(400),
    fontSize: tokens.typography.size.caption,
    lineHeight: tokens.typography.size.caption * tokens.typography.lineHeight.body,
    color: tokens.color.semantic.textSecondary,
    marginTop: 2,
  },
  price: {
    ...ui(800),
    fontSize: tokens.typography.size.small,
    color: tokens.color.base.goldHi,
  },
  counter: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 18,
    paddingVertical: tokens.spacing[2],
  },
  counterButton: {
    width: 46,
    height: 46,
    borderRadius: tokens.radius.md,
    borderWidth: tokens.border.width,
    borderColor: tokens.color.semantic.border,
    backgroundColor: tokens.color.semantic.surfaceCard,
    alignItems: "center",
    justifyContent: "center",
  },
  counterButtonDisabled: {
    opacity: 0.3,
  },
  counterSign: {
    ...ui(500),
    fontSize: 22,
    lineHeight: 26,
    color: tokens.color.base.goldHi,
  },
  counterValue: {
    ...ui(800),
    fontSize: 30,
    minWidth: 64,
    textAlign: "center",
    color: tokens.color.semantic.textPrimary,
  },
});

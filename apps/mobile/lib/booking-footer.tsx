import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";
import { tokens, ui } from "@protego/ui";
import { bookingStyles as s } from "./booking-styles";

interface BookingFooterProps {
  /** The step's button. */
  label: string;
  onPress: () => void;
  disabled?: boolean;
  busy?: boolean;
  /**
   * The price as far as it is known, said next to the button: "79 lei".
   * Left out while there is nothing honest to say (no route yet).
   */
  price?: string | null;
  /** What that price is for, in a few words: "în Oradea", "cu opțiunile alese". */
  priceCaption?: string | null;
  /** For screen readers, the price and its caption as one sentence. */
  priceLabel?: string;
}

/**
 * The bottom of a booking step: the price so far on the left, the
 * step's button on the right (audit of 2026-12-11, proposal B5: the
 * client sees the price as soon as the route is known, not five screens
 * later). Without a price it is the button alone, full width.
 *
 * The price is a preview worked out on the device from the same
 * settings the server uses; the offer the server makes is what counts.
 */
export function BookingFooter({ label, onPress, disabled, busy, price, priceCaption, priceLabel }: BookingFooterProps) {
  const off = Boolean(disabled) || Boolean(busy);
  return (
    <View style={styles.row}>
      {price ? (
        <View style={styles.price} accessible accessibilityLabel={priceLabel ?? price}>
          <Text style={styles.amount} numberOfLines={1}>
            {price}
          </Text>
          {priceCaption ? (
            <Text style={styles.caption} numberOfLines={2}>
              {priceCaption}
            </Text>
          ) : null}
        </View>
      ) : null}
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ disabled: off }}
        aria-disabled={off}
        style={[s.button, styles.button, off && s.buttonDisabled]}
        disabled={off}
        onPress={onPress}
      >
        {busy ? <ActivityIndicator color="#161307" /> : <Text style={s.buttonText}>{label}</Text>}
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: tokens.spacing[4],
  },
  price: {
    flexShrink: 1,
    maxWidth: "48%",
  },
  amount: {
    ...ui(800),
    fontSize: tokens.typography.size.h3,
    color: tokens.color.base.goldHi,
  },
  caption: {
    ...ui(500),
    fontSize: tokens.typography.size.caption,
    color: tokens.color.semantic.textSecondary,
  },
  button: {
    flex: 1,
  },
});

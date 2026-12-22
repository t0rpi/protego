import { ActivityIndicator, StyleSheet, Text, type PressableProps } from "react-native";
import { HoldPressable } from "./HoldPressable";
import { tokens } from "../tokens";
import { ui } from "../typography";
import { webOnly } from "../web";

interface SOSButtonProps extends Omit<PressableProps, "style" | "children"> {
  /** `lg` = the Shield tab's main trigger (170); `md` = the overlay on a mission map (58). */
  size?: "md" | "lg";
  /** Line under "SOS" on the large button ("ține apăsat 3 secunde", or the live countdown). */
  sublabel?: string;
  /** True while the finger is down and the 3 s hold is counting. */
  holding?: boolean;
  loading?: boolean;
}

/**
 * design/HANDOFF.md §3 SOSButton. Activation is the CALLER's job and is
 * always a 3-second hold with release = cancel (never a tap) — this
 * component only draws the states. Red here is the one place besides
 * errors where red is allowed. Always shown together with Disclaimer112.
 * A HoldPressable, so a long touch in a phone's browser stays a press.
 */
export function SOSButton({ size = "md", sublabel, holding, loading, disabled, ...pressableProps }: SOSButtonProps) {
  const lg = size === "lg";
  return (
    <HoldPressable
      accessibilityRole="button"
      accessibilityState={{ disabled: Boolean(disabled), busy: Boolean(loading) }}
      disabled={disabled}
      style={[
        styles.base,
        lg ? styles.lg : styles.md,
        holding ? styles.holding : null,
        holding ? webOnly({ boxShadow: `0 0 0 12px rgba(229,72,77,0.22), ${tokens.shadow.sos}` }) : null,
        disabled ? styles.disabled : null,
      ]}
      {...pressableProps}
    >
      {loading ? (
        <ActivityIndicator color="#fff" />
      ) : (
        <>
          <Text style={lg ? styles.labelLg : styles.labelMd}>SOS</Text>
          {lg && sublabel ? <Text style={styles.sublabel}>{sublabel}</Text> : null}
        </>
      )}
    </HoldPressable>
  );
}

const styles = StyleSheet.create({
  base: {
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: tokens.color.base.danger,
    ...webOnly({
      backgroundImage: `radial-gradient(circle at 35% 30%, #FF6B70, ${tokens.color.base.danger})`,
      boxShadow: tokens.shadow.sos,
    }),
  },
  md: {
    width: 58,
    height: 58,
    borderRadius: 29,
  },
  lg: {
    width: 170,
    height: 170,
    borderRadius: 85,
    gap: 4,
  },
  holding: {
    transform: [{ scale: 0.94 }],
  },
  disabled: {
    opacity: 0.45,
  },
  labelMd: {
    ...ui(800),
    fontSize: 13,
    color: "#fff",
  },
  labelLg: {
    ...ui(800),
    fontSize: 30,
    letterSpacing: 2,
    color: "#fff",
  },
  sublabel: {
    ...ui(600),
    fontSize: tokens.typography.size.caption,
    letterSpacing: 0.4,
    color: "#fff",
    opacity: 0.85,
  },
});

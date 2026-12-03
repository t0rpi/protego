import { Platform, type ViewStyle } from "react-native";

/**
 * Gradients and soft glows exist in the design (gold button, SOS glow,
 * trust bar) but React Native has no portable way to paint them without
 * a native module (expo-linear-gradient, react-native-svg) — and adding
 * one means a new native build. Until that build, the web target gets
 * the real CSS and the phone keeps the flat colour the style already
 * sets. Returns {} on native, so it is safe to spread anywhere.
 */
export function webOnly(style: Record<string, string | number>): ViewStyle {
  return Platform.OS === "web" ? (style as ViewStyle) : {};
}

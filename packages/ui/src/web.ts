import { Platform } from "react-native";

/**
 * Gradients and soft glows exist in the design (gold button, SOS glow,
 * trust bar) but React Native has no portable way to paint them without
 * a native module (expo-linear-gradient, react-native-svg) — and adding
 * one means a new native build. Until that build, the web target gets
 * the real CSS and the phone keeps the flat colour the style already
 * sets. Returns {} on native, so it is safe to spread anywhere.
 */
export function webOnly(style: Record<string, string | number>): object {
  // Typed as a plain object on purpose: these are CSS properties React
  // Native's style types do not know, and spreading an `object` adds
  // nothing to the type of the style it is spread into (a view style, a
  // text style or a text input's), so it fits all three.
  return Platform.OS === "web" ? style : {};
}

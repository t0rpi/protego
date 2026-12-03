/**
 * Font families the way React Native needs them: one family NAME per
 * weight (that is how @expo-google-fonts registers them, on the phone
 * and on the web build alike). So a style picks its weight through the
 * family — `...ui(700)` — and must NOT also set `fontWeight`: on top of
 * a face that is already bold, Android and browsers synthesize a second,
 * fake bold.
 *
 * design/HANDOFF.md §2: Manrope for all UI; Cinzel ONLY for the PROTEGO
 * wordmark and agent monograms. The app loads the files at boot
 * (apps/mobile/lib/fonts.ts); this package only names them.
 */
export const fontFamily = {
  ui: {
    400: "Manrope_400Regular",
    500: "Manrope_500Medium",
    600: "Manrope_600SemiBold",
    700: "Manrope_700Bold",
    800: "Manrope_800ExtraBold",
  },
  display: {
    500: "Cinzel_500Medium",
    600: "Cinzel_600SemiBold",
    700: "Cinzel_700Bold",
  },
} as const;

export type UiWeight = keyof typeof fontFamily.ui;
export type DisplayWeight = keyof typeof fontFamily.display;

export function ui(weight: UiWeight = 400): { fontFamily: string } {
  return { fontFamily: fontFamily.ui[weight] };
}

export function display(weight: DisplayWeight = 600): { fontFamily: string } {
  return { fontFamily: fontFamily.display[weight] };
}

/** The design gives letter-spacing in em; React Native wants points. */
export function tracking(em: number, fontSize: number): number {
  return Math.round(em * fontSize * 100) / 100;
}

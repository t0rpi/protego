import { Cinzel_500Medium } from "@expo-google-fonts/cinzel/500Medium";
import { Cinzel_600SemiBold } from "@expo-google-fonts/cinzel/600SemiBold";
import { Cinzel_700Bold } from "@expo-google-fonts/cinzel/700Bold";
import { Manrope_400Regular } from "@expo-google-fonts/manrope/400Regular";
import { Manrope_500Medium } from "@expo-google-fonts/manrope/500Medium";
import { Manrope_600SemiBold } from "@expo-google-fonts/manrope/600SemiBold";
import { Manrope_700Bold } from "@expo-google-fonts/manrope/700Bold";
import { Manrope_800ExtraBold } from "@expo-google-fonts/manrope/800ExtraBold";

/**
 * The two design typefaces (design/HANDOFF.md §2), loaded once in the
 * root layout. Both packages were already dependencies; nothing loaded
 * them, so every screen fell back to the system font. The keys are the
 * family names @protego/ui's typography.ts refers to — keep them in
 * step. Bundled with the app, so loading never touches the network.
 */
export const appFonts = {
  Manrope_400Regular,
  Manrope_500Medium,
  Manrope_600SemiBold,
  Manrope_700Bold,
  Manrope_800ExtraBold,
  Cinzel_500Medium,
  Cinzel_600SemiBold,
  Cinzel_700Bold,
};

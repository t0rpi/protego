import { StyleSheet, Text, View } from "react-native";
import { useTranslation } from "react-i18next";
import { tokens, ui } from "@protego/ui";
import { TEST_BUILD } from "./test-build";

/**
 * The strip at the top of every screen of the test link. It takes its
 * own row instead of floating over the screen, so it never covers a
 * back button or a title. See lib/test-build.ts.
 */
export function TestBuildBanner() {
  const { t } = useTranslation();
  if (!TEST_BUILD) return null;
  return (
    <View style={styles.strip} accessibilityRole="text">
      <Text style={styles.text} numberOfLines={1}>
        {t("testBuild.banner")}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  strip: {
    backgroundColor: tokens.color.base.gold,
    paddingVertical: 4,
    paddingHorizontal: tokens.spacing[3],
    alignItems: "center",
  },
  text: {
    ...ui(700),
    color: tokens.color.semantic.textOnGold,
    fontSize: 11,
    letterSpacing: 0.6,
    textTransform: "uppercase",
  },
});

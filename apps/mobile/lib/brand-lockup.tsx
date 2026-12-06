import { Image, StyleSheet, Text, View } from "react-native";
import { useTranslation } from "react-i18next";
import { Wordmark, tokens } from "@protego/ui";

// The design's own wolf (assets/wolf-gradient.svg), rendered to PNG.
const wolf = require("../assets/brand/wolf-gradient.png") as number;

/**
 * The PROTEGO logo as on the design's splash: the wolf above the
 * wordmark, with the tagline. It opens the sign-in screens, the first
 * thing a person sees of the app. One component, so the logo is the
 * same wherever it stands; in screen headers the wordmark alone is used
 * (`Wordmark`, 19 px), as the design has it.
 */
export function BrandLockup() {
  const { t } = useTranslation();
  return (
    <View style={styles.brand} accessible accessibilityRole="header" accessibilityLabel={t("common.appName")}>
      <Image source={wolf} style={styles.wolf} accessibilityIgnoresInvertColors />
      <Wordmark size={30} />
      <Text style={styles.tagline}>{t("common.tagline")}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  brand: {
    alignItems: "center",
    gap: tokens.spacing[3],
    marginBottom: tokens.spacing[4],
  },
  wolf: {
    width: 96,
    height: 96,
  },
  tagline: {
    color: tokens.color.base.steel,
    fontSize: tokens.typography.size.body,
    textAlign: "center",
  },
});

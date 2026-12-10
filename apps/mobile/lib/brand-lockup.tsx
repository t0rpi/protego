import { Image, StyleSheet, Text, View } from "react-native";
import { useTranslation } from "react-i18next";
import { Wordmark, tokens } from "@protego/ui";

// The design's own wolf (assets/wolf-gradient.svg), rendered to PNG.
const wolf = require("../assets/brand/wolf-gradient.png") as number;
// The same drawing with a heavier line, for header size: at 28 px the
// line of the large one would be thinner than a pixel.
const wolfMark = require("../assets/brand/wolf-mark.png") as number;

/**
 * The PROTEGO logo as on the design's splash: the wolf above the
 * wordmark, with the tagline. It opens the sign-in screens, the first
 * thing a person sees of the app.
 */
export function BrandLockup({ tag }: { tag?: string } = {}) {
  const { t } = useTranslation();
  // The wordmark is the heading; the wolf is decoration. The group used
  // to be a heading too, which put a heading inside a heading on web.
  return (
    <View style={styles.brand}>
      <Image source={wolf} style={styles.wolf} accessibilityIgnoresInvertColors />
      <Wordmark size={30} />
      {/* Whose door this is, when it is not everyone's ("Agent"). */}
      {tag ? <Text style={styles.tag}>{tag}</Text> : null}
      <Text style={styles.tagline}>{t("common.tagline")}</Text>
    </View>
  );
}

/**
 * The PROTEGO logo for a screen header: the wolf beside the wordmark,
 * the same as in the site's header and in the dispatcher console.
 *
 * A deliberate departure from the design, whose app headers carry the
 * wordmark alone: the founder asked for one logo everywhere (2026-12-06)
 * and left where the wolf goes to us. Used on the client's Home and
 * Shield and on the agent's home.
 */
export function BrandHeader() {
  return (
    <View style={styles.header}>
      <Image source={wolfMark} style={styles.headerWolf} accessibilityIgnoresInvertColors />
      <Wordmark size={19} />
    </View>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: "row",
    alignItems: "center",
    // The wordmark pads itself on the left by its own tracking (about
    // 6 px at this size); with this the wolf sits 11 px from the "P",
    // as on the site.
    gap: 5,
  },
  headerWolf: {
    width: 28,
    height: 28,
  },
  brand: {
    alignItems: "center",
    gap: tokens.spacing[3],
    marginBottom: tokens.spacing[4],
  },
  wolf: {
    width: 96,
    height: 96,
  },
  tag: {
    color: tokens.color.base.gold,
    fontSize: 12,
    fontWeight: "700",
    letterSpacing: 4,
    textTransform: "uppercase",
    borderWidth: 1,
    borderColor: tokens.color.base.gold,
    borderRadius: 999,
    paddingVertical: 3,
    paddingHorizontal: 12,
    overflow: "hidden",
  },
  tagline: {
    color: tokens.color.base.steel,
    fontSize: tokens.typography.size.body,
    textAlign: "center",
  },
});

import type { ReactNode } from "react";
import { StyleSheet, Text, View } from "react-native";
import { tokens } from "../tokens";
import { ui } from "../typography";
import { webOnly } from "../web";

interface TrustBarProps {
  /** The wolf line mark, 30px (design/assets/wolf-line.svg). */
  icon?: ReactNode;
  /** Plain text with <TrustBarStrong> around the words that carry the trust. */
  children: ReactNode;
}

/** design/HANDOFF.md §3 TrustBar (`.pg-trustbar`) — the warm, gold-tinted
 * reassurance strip under the services. */
export function TrustBar({ icon, children }: TrustBarProps) {
  return (
    <View style={styles.bar}>
      {icon}
      <Text style={styles.text}>{children}</Text>
    </View>
  );
}

/** The highlighted words inside a TrustBar ("atestați IGPR"). */
export function TrustBarStrong({ children }: { children?: ReactNode }) {
  return <Text style={styles.strong}>{children}</Text>;
}

const styles = StyleSheet.create({
  bar: {
    flexDirection: "row",
    alignItems: "center",
    gap: tokens.spacing[3],
    paddingVertical: 14,
    paddingHorizontal: tokens.spacing[4],
    borderRadius: tokens.radius.md,
    borderWidth: tokens.border.width,
    borderColor: tokens.color.base.lineGold,
    // Midpoint of the design's gradient (#161207 → #14161A); the web
    // build paints the gradient itself.
    backgroundColor: "#151410",
    ...webOnly({ backgroundImage: tokens.gradient.trust.css }),
  },
  text: {
    ...ui(400),
    flex: 1,
    fontSize: tokens.typography.size.caption,
    lineHeight: tokens.typography.size.caption * tokens.typography.lineHeight.note,
    color: tokens.color.semantic.textSecondary,
  },
  strong: {
    ...ui(700),
    color: tokens.color.base.goldHi,
  },
});

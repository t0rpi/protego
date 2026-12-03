import type { ReactNode } from "react";
import { StyleSheet, Text, View } from "react-native";
import { tokens } from "../tokens";
import { ui } from "../typography";

interface Disclaimer112Props {
  /** The full sentence, e.g. legal.not112. */
  text: string;
  /** Its opening words, shown in bold when `text` starts with them (legal.not112Short). */
  strong?: string;
  /** A phone line icon, 18px, steel. */
  icon?: ReactNode;
  compact?: boolean;
}

/**
 * design/HANDOFF.md §1/§3 Disclaimer112 (`.pg-112`) — "PROTEGO nu
 * înlocuiește 112" on EVERY surface with an SOS trigger (Shield tab,
 * active-SOS screen, mission map). Never omissible on those surfaces.
 * A calm bordered note, not a red alert: red is for SOS and errors only.
 */
export function Disclaimer112({ text, strong, icon, compact }: Disclaimer112Props) {
  const lead = strong && text.startsWith(strong) ? strong : null;
  return (
    <View style={[styles.container, compact ? styles.compact : null]} accessibilityRole="text">
      {icon ? <View style={styles.icon}>{icon}</View> : null}
      <Text style={styles.text}>
        {lead ? <Text style={styles.strong}>{lead}</Text> : null}
        {lead ? text.slice(lead.length) : text}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 10,
    paddingVertical: tokens.spacing[3],
    paddingHorizontal: 14,
    borderRadius: tokens.radius.sm,
    backgroundColor: tokens.color.semantic.surfaceCard,
    borderWidth: tokens.border.width,
    borderColor: tokens.color.semantic.border,
  },
  compact: {
    paddingVertical: tokens.spacing[2],
    paddingHorizontal: tokens.spacing[3],
  },
  icon: {
    marginTop: 1,
  },
  text: {
    ...ui(400),
    flex: 1,
    color: tokens.color.semantic.textSecondary,
    fontSize: tokens.typography.size.caption,
    lineHeight: tokens.typography.size.caption * tokens.typography.lineHeight.note,
  },
  strong: {
    ...ui(700),
    color: tokens.color.semantic.textPrimary,
  },
});

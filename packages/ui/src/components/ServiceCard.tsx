import type { ReactNode } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { tokens } from "../tokens";
import { ui } from "../typography";

interface ServiceCardProps {
  title: string;
  description: string;
  /**
   * One short line under the description, in gold: what the card costs
   * ("de la 79 lei"). The caller reads the amount from the settings and
   * hands over the finished text; left out, the card shows no price.
   */
  note?: string;
  /** A line icon; the card tints the tile, the caller picks the glyph. */
  icon?: ReactNode;
  /** Trailing chevron — a slot, because this package ships no icon set. */
  trailing?: ReactNode;
  /** `lg` = a service on Home (design `.pg-svc`); `md` = a Shield tool (`.tool`). */
  size?: "lg" | "md";
  /** Gold border — the card that needs attention now (an active mission). */
  highlighted?: boolean;
  onPress?: () => void;
}

/**
 * design/HANDOFF.md §3 ServiceCard. The WHOLE card is the button: icon
 * tile, title, one line of description, chevron. No button inside it —
 * a gold button per card is exactly what the design rules out ("max UN
 * buton gold per ecran").
 */
export function ServiceCard({
  title,
  description,
  note,
  icon,
  trailing,
  size = "lg",
  highlighted,
  onPress,
}: ServiceCardProps) {
  const lg = size === "lg";
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={note ? `${title}. ${description} ${note}.` : `${title}. ${description}`}
      onPress={onPress}
      style={({ pressed }: { pressed: boolean }) => [
        styles.card,
        lg ? styles.cardLg : styles.cardMd,
        highlighted || pressed ? styles.cardActive : null,
      ]}
    >
      {icon ? <View style={[styles.tile, lg ? styles.tileLg : styles.tileMd]}>{icon}</View> : null}
      <View style={styles.text}>
        <Text style={lg ? styles.titleLg : styles.titleMd}>{title}</Text>
        <Text style={lg ? styles.descLg : styles.descMd}>{description}</Text>
        {note ? <Text style={styles.note}>{note}</Text> : null}
      </View>
      {trailing ? <View style={styles.trailing}>{trailing}</View> : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: tokens.color.semantic.surfaceCard,
    borderWidth: tokens.border.width,
    borderColor: tokens.color.semantic.border,
  },
  cardLg: {
    gap: 15,
    padding: 18,
    borderRadius: tokens.radius.xl,
  },
  cardMd: {
    gap: 14,
    paddingVertical: 15,
    paddingHorizontal: tokens.spacing[4],
    borderRadius: tokens.radius.md,
  },
  cardActive: {
    borderColor: tokens.color.base.gold,
  },
  tile: {
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: tokens.color.semantic.accentSoft,
  },
  tileLg: {
    width: 52,
    height: 52,
    borderRadius: tokens.radius.md,
  },
  tileMd: {
    width: 44,
    height: 44,
    borderRadius: tokens.radius.sm,
  },
  text: {
    flex: 1,
    minWidth: 0,
  },
  titleLg: {
    ...ui(800),
    fontSize: 16.5,
    color: tokens.color.semantic.textPrimary,
  },
  titleMd: {
    ...ui(700),
    fontSize: tokens.typography.size.body,
    color: tokens.color.semantic.textPrimary,
  },
  descLg: {
    ...ui(400),
    fontSize: 12.5,
    lineHeight: 12.5 * tokens.typography.lineHeight.body,
    color: tokens.color.semantic.textSecondary,
    marginTop: 3,
  },
  descMd: {
    ...ui(400),
    fontSize: tokens.typography.size.caption,
    lineHeight: tokens.typography.size.caption * tokens.typography.lineHeight.body,
    color: tokens.color.semantic.textSecondary,
    marginTop: 2,
  },
  note: {
    ...ui(700),
    fontSize: 12.5,
    color: tokens.color.base.goldHi,
    marginTop: 6,
  },
  trailing: {
    marginLeft: "auto",
  },
});

import type { ReactNode } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { tokens } from "../tokens";
import { ui } from "../typography";

interface SituationTileProps {
  /** What the person has to do, in their words: "Ies din club". */
  title: string;
  /** The service it opens, and for how long where that is known: "Însoțire · 30 de minute". */
  meta: string;
  /** What it costs at the least ("de la 99 lei"); left out, the tile shows no price. */
  price?: string;
  /** A fuller sentence for screen readers; the tile itself has no room for it. */
  description?: string;
  /** A line icon; the tile tints its square, the caller picks the glyph. */
  icon?: ReactNode;
  onPress?: () => void;
}

/**
 * One answer to "Ce ai de făcut?" on Home, half a row wide. Like the
 * service card, the WHOLE tile is the button; it is its smaller, upright
 * sibling: icon on top, the situation in bold, then the service it
 * opens and the starting price. The caller lays two of them on a row.
 */
export function SituationTile({ title, meta, price, description, icon, onPress }: SituationTileProps) {
  const spoken = [title, description, meta, price].filter(Boolean).join(". ");
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${spoken}.`}
      onPress={onPress}
      style={({ pressed }: { pressed: boolean }) => [styles.tile, pressed ? styles.tileActive : null]}
    >
      {icon ? <View style={styles.icon}>{icon}</View> : null}
      <Text style={styles.title}>{title}</Text>
      <View style={styles.foot}>
        <Text style={styles.meta}>{meta}</Text>
        {price ? <Text style={styles.price}>{price}</Text> : null}
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  tile: {
    // Two to a row whatever the width: each takes just under half and
    // grows into what the gap leaves.
    flexBasis: "46%",
    flexGrow: 1,
    minWidth: 0,
    padding: 13,
    gap: 9,
    backgroundColor: tokens.color.semantic.surfaceCard,
    borderWidth: tokens.border.width,
    borderColor: tokens.color.semantic.border,
    borderRadius: tokens.radius.md,
  },
  tileActive: {
    borderColor: tokens.color.base.gold,
  },
  icon: {
    width: 36,
    height: 36,
    borderRadius: tokens.radius.sm,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: tokens.color.semantic.accentSoft,
  },
  title: {
    ...ui(700),
    fontSize: tokens.typography.size.body,
    lineHeight: tokens.typography.size.body * tokens.typography.lineHeight.tight,
    color: tokens.color.semantic.textPrimary,
  },
  // Pushed to the bottom, so two tiles on a row line up their last
  // lines even when one title wraps and the other does not.
  foot: {
    marginTop: "auto",
    gap: 2,
  },
  meta: {
    ...ui(500),
    fontSize: tokens.typography.size.caption,
    lineHeight: tokens.typography.size.caption * tokens.typography.lineHeight.body,
    color: tokens.color.semantic.textSecondary,
  },
  price: {
    ...ui(700),
    fontSize: 12.5,
    color: tokens.color.base.goldHi,
  },
});

import { useState } from "react";
import { Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useTranslation } from "react-i18next";
import { composePlaceDetails, PLACE_DETAILS_MAX_LENGTH, type PlaceDetails, type PlaceKind } from "@protego/domain";
import { Chip, tokens, ui } from "@protego/ui";
import { bookingStyles as s } from "./booking-styles";

const KINDS: { kind: PlaceKind; labelKey: string }[] = [
  { kind: "house", labelKey: "booking.placeHouse" },
  { kind: "block", labelKey: "booking.placeBlock" },
  { kind: "other", labelKey: "booking.placeOther" },
];

/**
 * What no map knows about a confirmed address, asked by kind of place
 * (founder, 2026-12-06: "with number, staircase, block, depending on
 * whether it is a house or a block"). The answers are written into the
 * mission's details line by @protego/domain composePlaceDetails().
 *
 * Nothing here is required: a client in a hurry can go on with the
 * address alone, as before.
 */
export function PlaceDetailsFields({
  value,
  onChange,
}: {
  value: PlaceDetails;
  onChange: (next: PlaceDetails) => void;
}) {
  const { t } = useTranslation();
  const set = (patch: Partial<PlaceDetails>) => onChange({ ...value, ...patch });
  // Most clients open this for a block of flats: its boxes are there from
  // the start, with no question to answer first (2026-12-22). "Casă" and
  // "Altceva" put them away. Nothing is stored about a block until one of
  // its boxes is filled in (composePlaceDetails).
  const shownKind: PlaceKind = value.kind ?? "block";
  // Each box keeps its name above it: a name written inside the box is
  // gone the moment something is typed, and "B" and "23" then say nothing
  // about which is the staircase and which the intercom (2026-12-22).
  const small = (field: "block" | "stair" | "floor" | "flat" | "intercom", labelKey: string, numeric = false) => (
    <View style={styles.small}>
      <Text style={styles.boxLabel}>{t(labelKey)}</Text>
      <TextInput
        style={s.input}
        accessibilityLabel={t(labelKey)}
        value={value[field]}
        onChangeText={(text) => set({ [field]: text })}
        maxLength={12}
        keyboardType={numeric ? "number-pad" : "default"}
        autoCapitalize="characters"
      />
    </View>
  );

  return (
    <View style={styles.box}>
      <Text style={s.label}>{t("booking.placeKindQuestion")}</Text>
      <View style={s.row}>
        {KINDS.map(({ kind, labelKey }) => (
          <Chip
            key={kind}
            label={t(labelKey)}
            selected={shownKind === kind}
            onPress={() => set({ kind })}
          />
        ))}
      </View>

      {shownKind === "block" ? (
        <View style={styles.grid}>
          {small("block", "booking.placeBlockPh")}
          {small("stair", "booking.placeStairPh")}
          {small("floor", "booking.placeFloorPh")}
          {small("flat", "booking.placeFlatPh")}
          {small("intercom", "booking.placeIntercomPh")}
        </View>
      ) : null}

      <TextInput
        style={s.input}
        placeholder={t(
          shownKind === "house"
            ? "booking.placeHouseNotePh"
            : shownKind === "block"
              ? "booking.placeBlockNotePh"
              : "booking.placeOtherPh"
        )}
        placeholderTextColor={tokens.color.semantic.textTertiary}
        accessibilityLabel={t("booking.addressDetailsLabel")}
        value={value.note}
        onChangeText={(text) => set({ note: text })}
        maxLength={PLACE_DETAILS_MAX_LENGTH}
      />
    </View>
  );
}

/**
 * The same details, asked for only on request (audit of 2026-12-11,
 * proposal B3): one row under a confirmed address, "Adaugă bloc, scară,
 * interfon", which opens the questions when tapped. Most bookings need
 * none of them, and three chips and a box under every address made the
 * first screen twice as long.
 *
 * At a destination only a note is asked ("note"): the agent takes the
 * client to the door, so the staircase and the intercom are the
 * client's to know there.
 *
 * Once something is filled in, the closed row says it back. Details
 * brought from the client's last mission at the same place say so under
 * the row (`remembered`), until the client touches them.
 */
export function PlaceDetailsOnRequest({
  value,
  onChange,
  mode,
  remembered = false,
}: {
  value: PlaceDetails;
  onChange: (next: PlaceDetails) => void;
  mode: "place" | "note";
  remembered?: boolean;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const line = composePlaceDetails(value);
  const prompt = t(mode === "note" ? "booking.placeNoteAdd" : "booking.placeDetailsAdd");

  return (
    <View style={styles.onRequest}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={line ? `${prompt}: ${line}` : prompt}
        // Both spellings: the web build reads only the aria-* one.
        accessibilityState={{ expanded: open }}
        aria-expanded={open}
        onPress={() => setOpen((isOpen) => !isOpen)}
        style={styles.requestRow}
        hitSlop={6}
      >
        <Ionicons name={line ? "create-outline" : "add"} size={16} color={tokens.color.base.goldHi} />
        <Text style={[styles.requestText, line ? styles.requestFilled : null]} numberOfLines={2}>
          {line ? t(mode === "note" ? "booking.placeNoteFilled" : "booking.placeDetailsFilled", { details: line }) : prompt}
        </Text>
        <Ionicons name={open ? "chevron-up" : "chevron-down"} size={14} color={tokens.color.semantic.textTertiary} />
      </Pressable>

      {remembered && line && !open ? <Text style={[s.note, styles.remembered]}>{t("booking.placeDetailsRemembered")}</Text> : null}

      {open && mode === "place" ? <PlaceDetailsFields value={value} onChange={onChange} /> : null}
      {open && mode === "note" ? (
        <TextInput
          style={s.input}
          placeholder={t("booking.placeNotePh")}
          placeholderTextColor={tokens.color.semantic.textTertiary}
          accessibilityLabel={t("booking.placeNoteAdd")}
          value={value.note}
          onChangeText={(text) => onChange({ ...value, note: text })}
          maxLength={PLACE_DETAILS_MAX_LENGTH}
          autoFocus
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  onRequest: {
    marginTop: tokens.spacing[1],
    gap: tokens.spacing[1],
  },
  requestRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: tokens.spacing[2],
    minHeight: 36,
    paddingHorizontal: tokens.spacing[1],
  },
  requestText: {
    ...ui(600),
    flexShrink: 1,
    fontSize: tokens.typography.size.caption,
    color: tokens.color.semantic.textSecondary,
  },
  requestFilled: {
    color: tokens.color.semantic.textPrimary,
  },
  remembered: {
    paddingHorizontal: tokens.spacing[1],
  },
  box: {
    marginTop: tokens.spacing[2],
    gap: tokens.spacing[2],
  },
  grid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: tokens.spacing[2],
  },
  small: {
    flexGrow: 1,
    flexBasis: 96,
    minWidth: 0,
    gap: 4,
  },
  boxLabel: {
    ...ui(600),
    fontSize: tokens.typography.size.caption,
    color: tokens.color.semantic.textTertiary,
    paddingHorizontal: tokens.spacing[1],
  },
});

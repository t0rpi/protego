import { StyleSheet, Text, TextInput, View } from "react-native";
import { useTranslation } from "react-i18next";
import { PLACE_DETAILS_MAX_LENGTH, type PlaceDetails, type PlaceKind } from "@protego/domain";
import { Chip, tokens } from "@protego/ui";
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
  const small = (field: "block" | "stair" | "floor" | "flat" | "intercom", labelKey: string, numeric = false) => (
    <TextInput
      style={[s.input, styles.small]}
      placeholder={t(labelKey)}
      placeholderTextColor={tokens.color.semantic.textTertiary}
      accessibilityLabel={t(labelKey)}
      value={value[field]}
      onChangeText={(text) => set({ [field]: text })}
      maxLength={12}
      keyboardType={numeric ? "number-pad" : "default"}
      autoCapitalize="characters"
    />
  );

  return (
    <View style={styles.box}>
      <Text style={s.label}>{t("booking.placeKindQuestion")}</Text>
      <View style={s.row}>
        {KINDS.map(({ kind, labelKey }) => (
          <Chip
            key={kind}
            label={t(labelKey)}
            selected={value.kind === kind}
            // A second tap takes the choice back.
            onPress={() => set({ kind: value.kind === kind ? null : kind })}
          />
        ))}
      </View>

      {value.kind === "block" ? (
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
          value.kind === "house"
            ? "booking.placeHouseNotePh"
            : value.kind === "block"
              ? "booking.placeBlockNotePh"
              : value.kind === "other"
                ? "booking.placeOtherPh"
                : "booking.addressDetailsPh"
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

const styles = StyleSheet.create({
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
  },
});

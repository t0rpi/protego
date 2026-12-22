import { useState, type ReactNode } from "react";
import { Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { useTranslation } from "react-i18next";
import {
  addressPrecision,
  withStreetNumber,
  type AddressPrecision,
  type LatLng,
  type PlaceDetails,
} from "@protego/domain";
import { Button, tokens, ui } from "@protego/ui";
import { bookingStyles as s } from "./booking-styles";
import { PlaceAutocompleteInput } from "./place-autocomplete-input";
import { PlaceDetailsOnRequest } from "./place-details-fields";
import { geocodeAddress, type PlacePrediction } from "./places";

/** How the house number of a street-level address was settled. */
export type NumberStatus = "notFound" | "skipped";

export interface ConfirmedAddress {
  address: string;
  /** Google's id for the confirmed point; null while the text is unconfirmed. */
  placeId: string | null;
  precision: AddressPrecision | null;
  /** Only for a street-level address, once the client answered "what number?". */
  numberStatus: NumberStatus | null;
  /**
   * Where the confirmed address is, when that is already known: the pin
   * the client set on the map, or the point a lookup returned. Absent
   * for an address picked from the suggestions, which come without one.
   */
  point?: LatLng | null;
}

/**
 * An address the booking can go on with: a confirmed point that is
 * either exact (a number, a named place) or a street whose number the
 * client has been asked for. A city or a district never is.
 */
export function isAddressReady(address: ConfirmedAddress): boolean {
  if (!address.placeId) return false;
  if (address.precision === "street") return address.numberStatus !== null;
  return address.precision !== "area";
}

interface AddressFieldProps {
  value: ConfirmedAddress;
  onChange: (next: ConfirmedAddress) => void;
  /** What kind of place it is and how to find the client there (block, staircase, flat). */
  place: PlaceDetails;
  onPlaceChange: (next: PlaceDetails) => void;
  placeholder: string;
  dot: "gold" | "dim";
  onFocus?: () => void;
  /** Shown under the field while no address is confirmed yet. */
  hint?: ReactNode;
  /** Shown under the address and its number question, above the place details (the pickup map). */
  below?: ReactNode;
  /**
   * What can be added about the place once it is confirmed: "place"
   * asks by kind (house, block with staircase and intercom, other),
   * "note" only a line of text. Either way only on request.
   */
  details?: "place" | "note" | "none";
  /** The details were brought from the client's last mission at this place. */
  placeRemembered?: boolean;
}

/**
 * One address of a booking, down to the door.
 *
 * The confirmed point is where the agent goes and where the route
 * distance is measured from, so the house number has to be part of
 * what Google confirms — not a note next to it. A suggestion that is
 * only a street ("Strada Alexandru Cazaban, Oradea") makes the field
 * ask "what number?" and look the numbered address up. When Google
 * does not know that number, the field says so: the distance is
 * measured to the street and the number travels in the text, for the
 * agent. The block, staircase, flat and intercom can be added below, on
 * request, by kind of place; no map knows those, and they never enter
 * the calculation.
 */
export function AddressField({
  value,
  onChange,
  place,
  onPlaceChange,
  placeholder,
  dot,
  onFocus,
  hint,
  below,
  details = "place",
  placeRemembered = false,
}: AddressFieldProps) {
  const { t } = useTranslation();
  const [number, setNumber] = useState("");
  const [checking, setChecking] = useState(false);
  const [lookupFailed, setLookupFailed] = useState(false);

  const askingNumber = Boolean(value.placeId) && value.precision === "street" && value.numberStatus === null;

  function handleSelect(prediction: PlacePrediction) {
    const precision = addressPrecision(prediction.types ?? [], prediction.has_street_number === true);
    setNumber("");
    setLookupFailed(false);
    onChange({
      address: prediction.description,
      // A city or a district is kept as text only: it is not a point an
      // agent can be sent to, so it never counts as confirmed.
      placeId: precision === "area" ? null : prediction.place_id,
      precision,
      numberStatus: null,
      point: prediction.location ?? null,
    });
  }

  async function confirmNumber() {
    const typed = number.trim();
    if (!typed || !value.placeId || checking) return;
    setChecking(true);
    setLookupFailed(false);
    const numbered = withStreetNumber(value.address, typed);
    try {
      const result = await geocodeAddress(numbered);
      if (result?.has_street_number) {
        onChange({
          address: result.formatted_address,
          placeId: result.place_id,
          precision: "exact",
          numberStatus: null,
          point: { lat: result.lat, lng: result.lng },
        });
      } else {
        // Google does not know this number. The street's own point stays
        // the confirmed one; the number is kept in the text for the agent.
        onChange({
          address: numbered,
          placeId: value.placeId,
          precision: "street",
          numberStatus: "notFound",
          point: value.point ?? null,
        });
      }
    } catch {
      setLookupFailed(true);
    } finally {
      setChecking(false);
    }
  }

  return (
    <View>
      <PlaceAutocompleteInput
        dot={dot}
        placeholder={placeholder}
        value={value.address}
        isConfirmed={Boolean(value.placeId)}
        onChangeText={(text) => {
          setNumber("");
          setLookupFailed(false);
          onChange({ address: text, placeId: null, precision: null, numberStatus: null });
        }}
        onSelect={handleSelect}
        onFocus={onFocus}
      />

      {!value.placeId && value.precision !== "area" ? hint : null}

      {value.precision === "area" ? <Text style={[s.note, styles.gap]}>{t("booking.addressTooVague")}</Text> : null}

      {askingNumber ? (
        <View style={styles.numberBox}>
          <Text style={styles.question}>{t("booking.numberQuestion")}</Text>
          <View style={styles.numberRow}>
            <TextInput
              style={[s.input, styles.numberInput]}
              placeholder={t("booking.numberPh")}
              placeholderTextColor={tokens.color.semantic.textTertiary}
              accessibilityLabel={t("booking.numberQuestion")}
              value={number}
              onChangeText={setNumber}
              onSubmitEditing={confirmNumber}
              maxLength={10}
              autoFocus
            />
            <Button
              variant="ghost"
              size="sm"
              label={t("booking.numberConfirm")}
              loading={checking}
              disabled={!number.trim()}
              onPress={confirmNumber}
            />
          </View>
          {lookupFailed ? <Text style={s.error}>{t("booking.numberLookupError")}</Text> : null}
          <Pressable
            accessibilityRole="button"
            disabled={checking}
            onPress={() => onChange({ ...value, numberStatus: "skipped" })}
          >
            <Text style={styles.skip}>{t("booking.numberSkip")}</Text>
          </Pressable>
        </View>
      ) : null}

      {value.numberStatus ? (
        <Text style={[s.note, styles.gap]}>
          {t(value.numberStatus === "notFound" ? "booking.numberNotFound" : "booking.numberSkipped")}
        </Text>
      ) : null}

      {/* What no map knows about the place, right under its address and
          above the map (2026-12-22: it sat under the map, away from the
          address it belongs to). */}
      {details !== "none" && isAddressReady(value) ? (
        <PlaceDetailsOnRequest mode={details} value={place} onChange={onPlaceChange} remembered={placeRemembered} />
      ) : null}

      {below}
    </View>
  );
}

const styles = StyleSheet.create({
  gap: {
    marginTop: tokens.spacing[2],
  },
  numberBox: {
    marginTop: tokens.spacing[2],
    padding: tokens.spacing[3],
    gap: tokens.spacing[2],
    borderWidth: tokens.border.width,
    borderColor: tokens.color.base.lineGold,
    borderRadius: tokens.radius.md,
    backgroundColor: tokens.color.semantic.accentSoft,
  },
  question: {
    ...ui(700),
    fontSize: tokens.typography.size.body,
    color: tokens.color.semantic.textPrimary,
  },
  numberRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: tokens.spacing[2],
  },
  numberInput: {
    flex: 1,
    minWidth: 0,
  },
  skip: {
    ...ui(600),
    fontSize: 13,
    color: tokens.color.semantic.textSecondary,
    textDecorationLine: "underline",
    paddingVertical: tokens.spacing[1],
  },
});

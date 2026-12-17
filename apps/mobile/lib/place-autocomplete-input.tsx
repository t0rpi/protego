import { useEffect, useRef, useState } from "react";
import { FlatList, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { useTranslation } from "react-i18next";
import { tokens, ui, webOnly } from "@protego/ui";
import { autocompletePlaces, geocodeAddress, type GeocodeResult, type PlacePrediction } from "./places";
import { bookingStyles as s } from "./booking-styles";
import { DEMO_PLACES, DEMO_TOOLS_ENABLED } from "./demo";

// Shorter text than this is not an address worth looking up.
const MIN_TYPED_LOOKUP_LENGTH = 5;
// How long after the field loses focus the typed text is looked up.
const BLUR_LOOKUP_DELAY_MS = 350;

function randomSessionToken(): string {
  return Math.random().toString(36).slice(2) + Date.now().toString(36);
}

interface PlaceAutocompleteInputProps {
  value: string;
  onChangeText: (text: string) => void;
  onSelect: (prediction: PlacePrediction) => void;
  /** Whether `value` already came from a confirmed selection (dropdown
   * tap or a previously-confirmed geocode) — while true, the geocode
   * confirmation banner stays hidden. */
  isConfirmed: boolean;
  placeholder?: string;
  /** Route marker inside the field, as in the design: gold = pickup, dim = destination. */
  dot?: "gold" | "dim";
  /** Client-6: lets a caller intercept focus to prompt for a disabled
   * GPS/permission state before the keyboard comes up — never blocks
   * typing, just fires alongside the normal focus behavior. */
  onFocus?: () => void;
}

/**
 * Address input backed by Google Places Autocomplete (via the
 * places-autocomplete Edge Function — see lib/places.ts). Replaces the
 * plain free-text pickup/destination fields (M7 QA founder decision:
 * clients can't know a route's km, so distance must be computed from
 * real addresses, not typed). A fresh session token is used per
 * autocomplete "session" (input -> selection), matching Google's
 * session-based Places billing model.
 *
 * Founder decision (2026-08-03): free-typed text that's never tapped
 * from the dropdown must not be silently geocoded and dispatched on —
 * "unirii 10" is genuinely ambiguous (Piata Unirii vs Strada Unirii).
 * Text that was not picked from the list gets a "Folosim adresa: X"
 * confirmation banner; confirming it calls the same onSelect path as a
 * dropdown tap, so the mission's stored address is always either a
 * tapped suggestion or an explicitly-confirmed formatted_address, never
 * raw ambiguous text silently accepted.
 *
 * One way to confirm at a time (audit of 2026-12-11, proposal B2): the
 * list is the way, and picking from it confirms the address. The banner
 * is only for text nobody picked: it is looked up when the client
 * leaves the field or presses Enter with unconfirmed text, or when the
 * list has nothing to offer — not on every pause in the typing, which
 * showed two ways to confirm at once and paid for a lookup each time.
 */
export function PlaceAutocompleteInput({
  value,
  onChangeText,
  onSelect,
  isConfirmed,
  placeholder,
  dot,
  onFocus,
}: PlaceAutocompleteInputProps) {
  const { t } = useTranslation();
  const [predictions, setPredictions] = useState<PlacePrediction[]>([]);
  const [geocodeSuggestion, setGeocodeSuggestion] = useState<GeocodeResult | null>(null);
  // Live tour 2026-12-03: with the Google key rejected, both lookups
  // below failed on every keystroke and the field just sat there — no
  // suggestions, no confirmation banner, no way past step 1, and not a
  // word to the client. An empty result is normal ("nothing matches
  // yet"); a FAILED lookup is not, and now says so.
  const [lookupFailed, setLookupFailed] = useState(false);
  const [focused, setFocused] = useState(false);
  const sessionTokenRef = useRef(randomSessionToken());
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const typedLookupTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Each lookup of typed text gets a number; an answer that is not the
  // latest one asked for (the text changed, a suggestion was picked) is
  // dropped.
  const typedLookupId = useRef(0);

  function cancelTypedLookup() {
    if (typedLookupTimer.current) clearTimeout(typedLookupTimer.current);
    typedLookupTimer.current = null;
    typedLookupId.current += 1;
  }

  // Looks up the text as it stands, for the confirmation banner.
  function lookUpTyped(text: string) {
    if (text.trim().length < MIN_TYPED_LOOKUP_LENGTH) return;
    typedLookupId.current += 1;
    const asked = typedLookupId.current;
    geocodeAddress(text)
      .then((result) => {
        if (asked !== typedLookupId.current) return;
        setGeocodeSuggestion(result);
        setLookupFailed(false);
      })
      .catch(() => {
        if (asked !== typedLookupId.current) return;
        setGeocodeSuggestion(null);
        setLookupFailed(true);
      });
  }

  useEffect(() => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    // A confirmed value is a suggestion the client already picked; looking
    // it up again only reopened the list under the field they had just
    // finished with (seen on the 2026-12-03 walkthrough).
    if (isConfirmed || value.trim().length < 3) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setPredictions([]);
      return;
    }
    debounceRef.current = setTimeout(() => {
      const asked = typedLookupId.current;
      autocompletePlaces(value, sessionTokenRef.current)
        .then((results) => {
          setPredictions(results);
          setLookupFailed(false);
          // Nothing in the list to pick from: the text itself is looked
          // up, unless it has changed or been confirmed meanwhile.
          if (results.length === 0 && asked === typedLookupId.current) lookUpTyped(value);
        })
        .catch(() => {
          setPredictions([]);
          setLookupFailed(true);
        });
    }, 300);
    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
  }, [value, isConfirmed]);

  // New text, or a confirmed address: whatever was found for the old
  // text no longer applies, and nothing is looked up for the new one
  // until the client leaves the field or the list comes back empty.
  useEffect(() => {
    cancelTypedLookup();
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setGeocodeSuggestion(null);
    return cancelTypedLookup;
  }, [value, isConfirmed]);

  function handleSelect(prediction: PlacePrediction) {
    cancelTypedLookup();
    setPredictions([]);
    setGeocodeSuggestion(null);
    sessionTokenRef.current = randomSessionToken();
    onSelect(prediction);
  }

  function handleConfirmGeocode() {
    if (!geocodeSuggestion) return;
    handleSelect({
      place_id: geocodeSuggestion.place_id,
      description: geocodeSuggestion.formatted_address,
      types: geocodeSuggestion.types,
      has_street_number: geocodeSuggestion.has_street_number,
      // The lookup already said where it is: nobody has to ask again.
      location: { lat: geocodeSuggestion.lat, lng: geocodeSuggestion.lng },
    });
  }

  return (
    <View>
      <View style={[fieldStyles.row, focused ? fieldStyles.rowFocused : null]}>
        {dot ? (
          <View
            style={[
              fieldStyles.dot,
              { backgroundColor: dot === "gold" ? tokens.color.base.gold : tokens.color.semantic.textTertiary },
            ]}
          />
        ) : null}
        <TextInput
          style={fieldStyles.input}
          value={value}
          onChangeText={onChangeText}
          onFocus={() => {
            setFocused(true);
            onFocus?.();
          }}
          onBlur={() => {
            setFocused(false);
            // Left with text nobody picked from the list. A moment's
            // wait first: tapping a suggestion also takes the focus
            // away, and that tap is the confirmation.
            if (isConfirmed || value.trim().length < MIN_TYPED_LOOKUP_LENGTH) return;
            const text = value;
            if (typedLookupTimer.current) clearTimeout(typedLookupTimer.current);
            typedLookupTimer.current = setTimeout(() => lookUpTyped(text), BLUR_LOOKUP_DELAY_MS);
          }}
          onSubmitEditing={() => {
            if (!isConfirmed) lookUpTyped(value);
          }}
          placeholder={placeholder}
          accessibilityLabel={placeholder}
          placeholderTextColor={tokens.color.semantic.textTertiary}
        />
      </View>
      {lookupFailed && !isConfirmed && value.trim().length >= 3 ? (
        <>
          <Text style={[s.error, { marginTop: tokens.spacing[1] }]}>{t("booking.addressLookupError")}</Text>
          {/* Test builds only (lib/demo.ts): a way past this step while the
              lookup is down, with an address that says DEMO. A real client
              never sees it — for them a confirmed address stays mandatory. */}
          {DEMO_TOOLS_ENABLED ? (
            <Pressable
              accessibilityRole="button"
              style={[s.chip, fieldStyles.demo]}
              onPress={() => handleSelect(dot === "dim" ? DEMO_PLACES.destination : DEMO_PLACES.pickup)}
            >
              <Text style={[s.chipText, fieldStyles.demoText]}>{t("booking.demoAddressCta")}</Text>
            </Pressable>
          ) : null}
        </>
      ) : null}
      {predictions.length > 0 ? (
        <View style={{ borderWidth: tokens.border.width, borderColor: tokens.color.base.line, borderRadius: tokens.radius.md, backgroundColor: tokens.color.base.graphite, marginTop: tokens.spacing[1] }}>
          <FlatList
            data={predictions}
            keyExtractor={(item) => item.place_id}
            keyboardShouldPersistTaps="handled"
            renderItem={({ item }) => (
              <Pressable
                style={{ paddingHorizontal: tokens.spacing[4], paddingVertical: tokens.spacing[3] }}
                onPress={() => handleSelect(item)}
              >
                <Text style={s.chipText}>{item.description}</Text>
              </Pressable>
            )}
          />
        </View>
      ) : null}
      {!isConfirmed && geocodeSuggestion ? (
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            borderWidth: tokens.border.width,
            borderColor: tokens.color.base.gold,
            borderRadius: tokens.radius.md,
            backgroundColor: tokens.color.base.goldDim,
            marginTop: tokens.spacing[1],
            padding: tokens.spacing[3],
            gap: tokens.spacing[2],
          }}
        >
          <Text style={[s.chipText, { flex: 1 }]}>
            {t("booking.usingAddress", { address: geocodeSuggestion.formatted_address })}
          </Text>
          <Pressable
            style={{ paddingHorizontal: tokens.spacing[3], paddingVertical: tokens.spacing[2] }}
            onPress={handleConfirmGeocode}
          >
            <Text style={[s.chipText, { color: tokens.color.base.gold, fontWeight: "700" }]}>
              {t("common.confirm")}
            </Text>
          </Pressable>
          <Pressable
            style={{ paddingHorizontal: tokens.spacing[2], paddingVertical: tokens.spacing[2] }}
            onPress={() => setGeocodeSuggestion(null)}
          >
            <Text style={s.chipText}>✕</Text>
          </Pressable>
        </View>
      ) : null}
    </View>
  );
}

// Design `.pg-field`: card surface, 14px radius, gold border while
// focused, and an optional 9px route dot before the text.
const fieldStyles = StyleSheet.create({
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: tokens.spacing[3],
    backgroundColor: tokens.color.semantic.surfaceCard,
    borderWidth: tokens.border.width,
    borderColor: tokens.color.semantic.border,
    borderRadius: tokens.radius.md,
    paddingHorizontal: tokens.spacing[4],
    minHeight: 50,
  },
  rowFocused: {
    borderColor: tokens.color.base.gold,
  },
  dot: {
    width: 9,
    height: 9,
    borderRadius: 4.5,
  },
  input: {
    ...ui(500),
    flex: 1,
    color: tokens.color.semantic.textPrimary,
    fontSize: tokens.typography.size.body,
    paddingVertical: 14,
    ...webOnly({ outlineStyle: "none" }),
  },
  demo: {
    alignSelf: "flex-start",
    marginTop: tokens.spacing[2],
    borderColor: tokens.color.base.lineGold,
  },
  demoText: {
    color: tokens.color.base.goldHi,
  },
});

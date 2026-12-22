import { useEffect, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useTranslation } from "react-i18next";
import {
  isSavedAs,
  placeToSave,
  quickPlaceFromSuggestions,
  quickPlacesFor,
  rebookedAddress,
  recentDestinations,
  SAVED_PLACE_KINDS,
  savedPlaceAsAddress,
  type QuickPlace,
  type SavedPlace,
  type SavedPlaceKind,
} from "@protego/domain";
import { Chip, tokens, ui } from "@protego/ui";
import { supabase } from "./supabase";
import { useAuth } from "./auth-context";
import { autocompletePlaces, geocodeAddress } from "./places";
import { isAddressReady, type ConfirmedAddress } from "./address-field";
import { bookingStyles as s } from "./booking-styles";

interface PlaceShortcutsProps {
  city: string;
  /** The destination as the booking holds it now. */
  destination: ConfirmedAddress;
  /** A shortcut was chosen: the booking takes it as its destination. */
  onPick: (address: ConfirmedAddress) => void;
  /**
   * Which half to show. A ride asks only "where to" on its first screen
   * ("shortcuts": saved places, station, airport, latest destinations)
   * and offers to save the destination on the next one ("save"). Left
   * out, both, as before.
   */
  part?: "all" | "shortcuts" | "save";
}

/** One address search, one token: what the search service bills by. */
function searchToken(): string {
  return Math.random().toString(36).slice(2) + Date.now().toString(36);
}

const KIND_LABEL: Record<SavedPlaceKind, string> = {
  home: "booking.placeHome",
  work: "booking.placeWork",
};

/**
 * The shortcuts under "Unde mergi?" (audit of 2026-12-11, proposal B7).
 *
 * While no destination is set: the client's saved places (home, work),
 * the city's station and airport, and the destinations of their latest
 * missions. A saved place is used as it was saved, with nothing looked
 * up; the others are looked up on the map once, when tapped (the
 * founder's rule: one lookup per confirmed place, none for browsing): a
 * recent destination like an address typed by hand, the station and the
 * airport through the address search, by name.
 *
 * Once a destination is confirmed: "Salvează ca Acasă / Serviciu", for
 * next time. A saved place is kept only because the client asked for
 * it, only they can read it, and they can delete it from here.
 */
export function PlaceShortcuts({ city, destination, onPick, part = "all" }: PlaceShortcutsProps) {
  const { t } = useTranslation();
  const { session } = useAuth();
  const userId = session?.user.id ?? null;
  const [saved, setSaved] = useState<SavedPlace[]>([]);
  // The saved places have been read. Until then nobody can tell whether
  // this destination is one of them, so saving it is not offered yet:
  // "Salvează ca Acasă" must not flash next to the client's own home.
  const [savedRead, setSavedRead] = useState(false);
  const [quick, setQuick] = useState<QuickPlace[]>([]);
  const [recent, setRecent] = useState<string[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  useEffect(() => {
    if (!userId) return;
    let cancelled = false;
    void (async () => {
      const [places, setting, missions] = await Promise.all([
        supabase.from("saved_places").select("kind, address, place_id, lat, lng, precision").eq("owner_id", userId),
        supabase.from("platform_settings").select("value").eq("key", "quick_places").maybeSingle(),
        supabase
          .from("missions")
          .select("destination_address")
          .eq("client_id", userId)
          .not("destination_address", "is", null)
          .order("created_at", { ascending: false })
          .limit(12),
      ]);
      if (cancelled) return;
      const own = (places.data ?? []).filter(
        (row): row is SavedPlace =>
          (row.kind === "home" || row.kind === "work") && (row.precision === "exact" || row.precision === "street")
      );
      setSaved(own);
      setSavedRead(true);
      setQuick(quickPlacesFor(setting.data?.value ?? null, city));
      setRecent(recentDestinations(missions.data ?? [], own));
    })();
    return () => {
      cancelled = true;
    };
  }, [userId, city]);

  // One lookup, as for an address typed by hand; a place the map knows
  // only as a town is not a destination.
  async function lookUp(key: string, query: string) {
    if (busy) return;
    setBusy(key);
    setNote(null);
    try {
      const found = rebookedAddress(query, await geocodeAddress(query));
      if (found) onPick(found);
      else setNote(t("booking.placeNotFound"));
    } catch {
      setNote(t("booking.placeNotFound"));
    }
    setBusy(null);
  }

  // The station and the airport are names, not addresses: the address
  // search is asked for the name and its first place is taken, as if
  // the client had typed it and tapped the first suggestion. One
  // request, when tapped. (The plain lookup answered "Gara Oradea" with
  // the name of the district around it: seen on the real map.)
  async function lookUpNamed(key: string, query: string) {
    if (busy) return;
    setBusy(key);
    setNote(null);
    try {
      const found = quickPlaceFromSuggestions(await autocompletePlaces(query, searchToken()));
      if (found) onPick(found);
      else setNote(t("booking.placeNotFound"));
    } catch {
      setNote(t("booking.placeNotFound"));
    }
    setBusy(null);
  }

  async function save(kind: SavedPlaceKind) {
    const row = placeToSave(kind, destination);
    if (!row || !userId || busy) return;
    setBusy(`save-${kind}`);
    setNote(null);
    const { error } = await supabase
      .from("saved_places")
      .upsert({ ...row, owner_id: userId }, { onConflict: "owner_id,kind" });
    setBusy(null);
    if (error) {
      setNote(t("booking.placeSaveError"));
      return;
    }
    setSaved((before) => [...before.filter((place) => place.kind !== kind), row]);
    setNote(t("booking.placeSaved", { place: t(KIND_LABEL[kind]) }));
  }

  async function remove(kind: SavedPlaceKind) {
    if (!userId || busy) return;
    setBusy(`remove-${kind}`);
    setNote(null);
    const { error } = await supabase.from("saved_places").delete().eq("owner_id", userId).eq("kind", kind);
    setBusy(null);
    if (error) {
      setNote(t("booking.placeSaveError"));
      return;
    }
    setSaved((before) => before.filter((place) => place.kind !== kind));
    setNote(t("booking.placeRemoved", { place: t(KIND_LABEL[kind]) }));
  }

  if (!userId) return null;

  const empty = !destination.placeId && destination.address.trim().length === 0;
  const ready = isAddressReady(destination);

  if (empty) {
    if (part === "save") return null;
    if (saved.length === 0 && quick.length === 0 && recent.length === 0) return null;
    return (
      <View style={styles.block}>
        <View style={styles.row}>
          {SAVED_PLACE_KINDS.map((kind) => {
            const place = saved.find((row) => row.kind === kind);
            if (!place) return null;
            return (
              <View key={kind} style={styles.savedChip}>
                <Chip label={t(KIND_LABEL[kind])} onPress={() => onPick(savedPlaceAsAddress(place))} />
                <Pressable
                  style={styles.remove}
                  accessibilityRole="button"
                  accessibilityLabel={t("booking.placeRemove", { place: t(KIND_LABEL[kind]) })}
                  disabled={busy !== null}
                  onPress={() => remove(kind)}
                >
                  <Ionicons name="close" size={16} color={tokens.color.semantic.textTertiary} />
                </Pressable>
              </View>
            );
          })}
          {quick.map((place) => (
            <Chip
              key={place.key}
              label={t(place.key === "station" ? "booking.placeStation" : "booking.placeAirport")}
              disabled={busy !== null && busy !== `quick-${place.key}`}
              onPress={() => lookUpNamed(`quick-${place.key}`, place.query)}
            />
          ))}
        </View>
        {recent.length > 0 ? (
          <View style={styles.recent}>
            <Text style={s.note}>{t("booking.placeRecent")}</Text>
            {recent.map((address) => (
              <Pressable
                key={address}
                style={styles.recentRow}
                accessibilityRole="button"
                disabled={busy !== null}
                onPress={() => lookUp(`recent-${address}`, address)}
              >
                <Ionicons name="time-outline" size={16} color={tokens.color.semantic.textTertiary} />
                <Text style={styles.recentText} numberOfLines={1}>
                  {address}
                </Text>
              </Pressable>
            ))}
          </View>
        ) : null}
        {busy && (busy.startsWith("quick-") || busy.startsWith("recent-")) ? (
          <Text style={s.note}>{t("booking.placeLooking")}</Text>
        ) : null}
        {note ? (
          <Text style={s.note} accessibilityLiveRegion="polite">
            {note}
          </Text>
        ) : null}
      </View>
    );
  }

  if (!ready || part === "shortcuts" || !savedRead) return null;

  const toSave = SAVED_PLACE_KINDS.filter((kind) => !isSavedAs(saved, kind, destination));
  if (toSave.length === 0 && !note) return null;

  return (
    <View style={styles.block}>
      {toSave.length > 0 ? (
        <View style={styles.row}>
          {toSave.map((kind) => (
            <Pressable
              key={kind}
              style={styles.saveLink}
              accessibilityRole="button"
              disabled={busy !== null}
              onPress={() => save(kind)}
            >
              <Ionicons name="bookmark-outline" size={15} color={tokens.color.base.gold} />
              <Text style={styles.saveText}>{t("booking.placeSaveAs", { place: t(KIND_LABEL[kind]) })}</Text>
            </Pressable>
          ))}
        </View>
      ) : null}
      {note ? (
        <Text style={s.note} accessibilityLiveRegion="polite">
          {note}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  block: {
    gap: tokens.spacing[2],
  },
  row: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    gap: tokens.spacing[2],
  },
  savedChip: {
    flexDirection: "row",
    alignItems: "center",
  },
  // The way to forget a saved place: its own small target next to it.
  remove: {
    width: 32,
    height: 40,
    alignItems: "center",
    justifyContent: "center",
  },
  recent: {
    gap: 2,
  },
  recentRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: tokens.spacing[2],
    minHeight: 40,
  },
  recentText: {
    ...ui(500),
    flex: 1,
    minWidth: 0,
    fontSize: tokens.typography.size.small,
    color: tokens.color.semantic.textSecondary,
  },
  saveLink: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    minHeight: 36,
    paddingRight: tokens.spacing[2],
  },
  saveText: {
    ...ui(600),
    fontSize: tokens.typography.size.small,
    color: tokens.color.semantic.textSecondary,
  },
});

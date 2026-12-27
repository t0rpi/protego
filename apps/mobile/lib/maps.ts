import type { TFunction } from "i18next";
import { Platform } from "react-native";
import { configureMaps } from "@protego/ui";

/**
 * Hands the real map its key, once, when the app starts.
 *
 * EXPO_PUBLIC_GOOGLE_MAPS_BROWSER_KEY is a browser key: it only draws
 * the map, it is visible to anyone who opens the web app (that cannot
 * be otherwise), and on Google's side it is tied to our own addresses
 * and to a daily limit. It is NOT the server key that looks up
 * addresses and routes; that one stays in the edge functions.
 *
 * Without it in a browser, and without EXPO_PUBLIC_MAP_FRAME_URL in the
 * installed app, the Map component draws the schematic map.
 */
export function installMaps(): void {
  configureMaps({
    browserKey: process.env.EXPO_PUBLIC_GOOGLE_MAPS_BROWSER_KEY,
    // The installed app: where the web app's map page is, so the real
    // map can be shown in a frame (packages/ui MapFrameView). A browser
    // draws the map itself and needs no frame.
    frameUrl: Platform.OS === "web" ? null : process.env.EXPO_PUBLIC_MAP_FRAME_URL,
  });
}

/** The words on the map's own buttons, in the user's language. */
export function mapLabels(t: TFunction) {
  return {
    satellite: t("tracking.mapSatellite"),
    map: t("tracking.mapDrawn"),
    zoomIn: t("tracking.mapZoomIn"),
    zoomOut: t("tracking.mapZoomOut"),
  };
}

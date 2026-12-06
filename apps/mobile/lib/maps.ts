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
 * Without it (a build that does not set it, or the installed app) the
 * Map component draws the schematic map.
 */
export function installMaps(): void {
  configureMaps({ browserKey: process.env.EXPO_PUBLIC_GOOGLE_MAPS_BROWSER_KEY });
}

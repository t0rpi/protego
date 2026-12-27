/**
 * The key the real map is loaded with in a browser.
 *
 * It is a BROWSER key: by its nature it is visible in the page of anyone
 * who opens the app, so it is not a secret. What protects it is on
 * Google's side: it only works from our own addresses, only for the map
 * display service, and under a daily limit. The server key (addresses,
 * routes) is a different one and never reaches a browser.
 *
 * Each app reads it from its own configuration at boot and hands it
 * here; this package reads no environment itself. Without a key the Map
 * component draws the schematic map it always drew.
 */
let browserKey: string | null = null;

let frameUrl: string | null = null;

export function configureMaps(config: {
  browserKey: string | null | undefined;
  /**
   * The installed app only: the address of the web app's `/map-frame`
   * page, which draws the real map inside a frame. Left out, the
   * installed app draws the schematic map.
   */
  frameUrl?: string | null;
}): void {
  const key = (config.browserKey ?? "").trim();
  browserKey = key.length > 0 ? key : null;
  const address = (config.frameUrl ?? "").trim();
  frameUrl = address.startsWith("https://") ? address : null;
}

/** Where the installed app finds the real map, or null when it has none. */
export function getMapFrameUrl(): string | null {
  return frameUrl;
}

export function getMapsBrowserKey(): string | null {
  return browserKey;
}

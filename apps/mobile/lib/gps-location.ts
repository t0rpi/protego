import { Linking, Platform } from "react-native";
import { reverseGeocode } from "./places";

export type PickupLocationResult =
  | { status: "ok"; formattedAddress: string; placeId: string }
  | { status: "services_disabled" }
  | { status: "permission_denied" }
  | { status: "unavailable" };

/**
 * GPS auto-location for the booking wizard's pickup field (2026-08-04
 * founder decision). Same "a new native module must never crash a build
 * that doesn't have it registered yet" guard as lib/push.ts — with one
 * extra wrinkle confirmed on-device (2026-08-04): a plain top-level
 * `import * as Location from "expo-location"` is NOT enough. Expo
 * Router eagerly requires every file under app/ at boot to build its
 * route table (unlike React Navigation's manual lazy imports), so
 * [service].tsx importing this module — even though the GPS function
 * itself only runs once the client reaches the "where" step — was
 * enough to touch expo-location's native binding at app launch, before
 * the dev-client APK that registers it had even been installed. A
 * try/catch around the async calls below doesn't help a crash that
 * happens at import time, before any of this code runs.
 *
 * Fix: require() the module lazily, inside the function, wrapped in its
 * own try/catch — the native binding is only ever touched when a caller
 * actually invokes getCurrentPickupLocation(), never at bundle load.
 */
type LocationModule = typeof import("expo-location");

function loadLocationModule(): LocationModule | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- deliberately lazy, see comment above
    return require("expo-location") as LocationModule;
  } catch {
    return null;
  }
}

/**
 * The device coordinate itself is never dispatched on — it's reverse-
 * geocoded to Google's own formatted_address/place_id (via the
 * geocode-address Edge Function), which the caller then feeds through
 * the exact same PlaceAutocompleteInput confirmation path a typed
 * address goes through (never auto-confirmed here).
 */
export async function getCurrentPickupLocation(): Promise<PickupLocationResult> {
  const position = await getCurrentDevicePosition();
  if (position.status !== "ok") {
    return { status: position.status };
  }
  try {
    const geocoded = await reverseGeocode(position.lat, position.lng);
    if (!geocoded) {
      return { status: "unavailable" };
    }
    return { status: "ok", formattedAddress: geocoded.formatted_address, placeId: geocoded.place_id };
  } catch {
    return { status: "unavailable" };
  }
}

export type DevicePositionResult =
  | { status: "ok"; lat: number; lng: number; /** How sure the device is, in metres, when it says. */ accuracy?: number | null }
  | { status: "services_disabled" }
  | { status: "permission_denied" }
  | { status: "unavailable" };

// A phone indoors, or one with location switched off at system level,
// can leave the request hanging with no answer at all. After this long
// the caller is told "unavailable" and can say so on screen, instead of
// a field that silently never fills (seen on the test link, 2026-12-06).
const POSITION_TIMEOUT_MS = 12000;

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("timeout")), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      }
    );
  });
}

/**
 * Where the device is now, or why that could not be read. Used for the
 * pickup prefill above and for the agent's position during a mission
 * (app/agent/mission). `fresh` asks the browser for a reading no older
 * than 15 seconds: by default it may hand back a position it already
 * had, which is fine for "where am I booking from" and wrong for a dot
 * that is supposed to move on someone's map.
 *
 * `quiet` never shows the permission question: the position is read
 * only if the person has already allowed it, and "permission_denied" is
 * returned otherwise. For moments when a question on screen would get
 * in the way (the SOS hold).
 */
export async function getCurrentDevicePosition(options?: {
  fresh?: boolean;
  quiet?: boolean;
}): Promise<DevicePositionResult> {
  const Location = loadLocationModule();
  if (!Location) {
    return { status: "unavailable" };
  }

  try {
    const servicesEnabled = await Location.hasServicesEnabledAsync();
    if (!servicesEnabled) {
      return { status: "services_disabled" };
    }

    const { status } = options?.quiet
      ? await Location.getForegroundPermissionsAsync()
      : await Location.requestForegroundPermissionsAsync();
    if (status !== "granted") {
      return { status: "permission_denied" };
    }

    const request = {
      accuracy: Location.Accuracy.Balanced,
      // Read only by the browser build (expo-location passes the options
      // through to navigator.geolocation there).
      ...(options?.fresh && Platform.OS === "web" ? { maximumAge: 15000 } : {}),
    };
    const position = await withTimeout(Location.getCurrentPositionAsync(request), POSITION_TIMEOUT_MS);
    return {
      status: "ok",
      lat: position.coords.latitude,
      lng: position.coords.longitude,
      accuracy: position.coords.accuracy ?? null,
    };
  } catch {
    return { status: "unavailable" };
  }
}

/**
 * Client-6 fix (2026-08-05): "when location is OFF, the address field
 * just says location is disabled — instead, tapping the field should
 * PROMPT to enable GPS (system dialog / settings link)." Android has a
 * real native "turn on location?" dialog (enableNetworkProviderAsync) —
 * iOS has no equivalent (Apple doesn't let apps toggle system location),
 * so the only option there is deep-linking to the app's own Settings
 * page.
 *
 * F7 fix (2026-08-07, audit-findings.md): declining that Android dialog
 * used to fall through to Linking.openSettings() anyway, forcing a
 * Settings-app redirect right after the client had just said no.
 * Checked expo-location's native Android source
 * (LocationModule.kt:288-303) to see whether "declined" could be told
 * apart from "device can't resolve this at all" — it can't: BOTH cases
 * throw the exact same LocationSettingsUnsatisfiedException, so there is
 * no reliable signal here to distinguish them. Given that, the only
 * choice that respects an explicit "no" is to never auto-redirect after
 * an Android rejection — Settings is reserved for the platforms/cases
 * where the native prompt was never shown at all (iOS has no such
 * dialog; here, the module failing to load at all).
 *
 * P1a fix (2026-08-07, founder QA): the above only ever handled the
 * *services* toggle (GPS on/off) — it never actually did anything for a
 * *permission* denial (a completely different Android subsystem), so
 * tapping the hint after denying the permission prompt called
 * enableNetworkProviderAsync() (irrelevant to permissions) and, on
 * Android, never fell through to Settings either — a real dead end,
 * matching the founder's report exactly. Permission requests, unlike
 * the services dialog, DO expose a reliable signal for this
 * (`canAskAgain`): Android lets you re-show the system prompt once
 * after a first decline, and only forces you to Settings once the user
 * has denied it enough times that the OS stops offering it — no
 * ambiguity here, unlike the services-toggle case above.
 */
/**
 * Whether the app may read the device's position right now, without
 * asking anything and without reading a position: for a screen that
 * only needs to say "the app does not have your location" (the agent's
 * home, 2026-12-24). "unavailable" when the device cannot tell.
 */
export async function deviceLocationAccess(): Promise<"granted" | "permission_denied" | "services_disabled" | "unavailable"> {
  const Location = loadLocationModule();
  if (!Location) return "unavailable";
  try {
    if (!(await Location.hasServicesEnabledAsync())) return "services_disabled";
    const { status } = await Location.getForegroundPermissionsAsync();
    return status === "granted" ? "granted" : "permission_denied";
  } catch {
    return "unavailable";
  }
}

export async function promptEnableLocation(kind: "services_disabled" | "permission_denied"): Promise<void> {
  const Location = loadLocationModule();
  if (!Location) {
    await openSettingsSafely();
    return;
  }

  if (kind === "permission_denied") {
    const current = await Location.getForegroundPermissionsAsync();
    if (current.canAskAgain) {
      await Location.requestForegroundPermissionsAsync();
      return;
    }
    await openSettingsSafely();
    return;
  }

  if (Platform.OS === "android") {
    try {
      await Location.enableNetworkProviderAsync();
    } catch {
      // Declined, or unresolvable — indistinguishable from this API, so
      // stay on manual entry rather than second-guess the client's "no".
    }
    return;
  }
  await openSettingsSafely();
}

async function openSettingsSafely(): Promise<void> {
  try {
    await Linking.openSettings();
  } catch {
    // Nothing more we can do — the client can still type the address.
  }
}

/**
 * Tells the caller when the browser can read the device's position
 * after all: the person switched the phone's location on, or allowed
 * this page in the browser's settings, after a first attempt came back
 * empty. The caller then runs its normal reading.
 *
 * Why this exists: a web page cannot switch location on and is not told
 * when someone else does. Switching it on from the phone's quick
 * settings does not even leave the page, so the "came back to the app"
 * retry never fires, and the pickup field stayed empty until the person
 * tapped the hint under it (founder, on a phone, 2026-12-06).
 *
 * How: one open watch on the browser's own location feed, which answers
 * by itself when a position arrives. It is only opened when this page
 * already has permission, so it never makes the browser ask its
 * question again, and it is one request, not a poll: a browser that
 * offers to switch location on is asked once. The watch is opened again
 * when the page comes back into view and when the permission becomes
 * "allowed"; when it goes back to "ask", the caller is told at once.
 *
 * Browser only. In the installed app the system has its own dialog
 * (promptEnableLocation above) and the return from Settings is caught
 * by the screen. Returns the function that stops watching.
 */
export function watchForDeviceLocation(onAvailable: () => void): () => void {
  if (Platform.OS !== "web" || typeof navigator === "undefined" || typeof document === "undefined") {
    return () => {};
  }
  const geolocation = navigator.geolocation;
  if (!geolocation || !navigator.permissions?.query) {
    return () => {};
  }

  let stopped = false;
  let watchId: number | null = null;
  let permission: PermissionStatus | null = null;

  const closeWatch = () => {
    if (watchId !== null) {
      geolocation.clearWatch(watchId);
      watchId = null;
    }
  };
  const openWatch = () => {
    if (stopped || permission?.state !== "granted") return;
    closeWatch();
    watchId = geolocation.watchPosition(
      () => {
        if (stopped) return;
        stop();
        onAvailable();
      },
      () => {
        // Still nothing. The watch stays open and answers when there is.
      },
      { maximumAge: 60000 }
    );
  };
  const onBackInView = () => {
    if (document.visibilityState === "visible") openWatch();
  };
  // The permission changed while the screen was waiting, so the person
  // has just done something about it. Allowed: watch for the position.
  // Back to "ask me" (they reset the page's permissions): hand over to
  // the caller's normal reading, which makes the browser ask its
  // question once. Still refused: nothing to do.
  const onPermissionChange = () => {
    if (stopped || !permission) return;
    if (permission.state === "granted") {
      openWatch();
    } else if (permission.state === "prompt") {
      stop();
      onAvailable();
    }
  };
  const stop = () => {
    stopped = true;
    closeWatch();
    permission?.removeEventListener("change", onPermissionChange);
    document.removeEventListener("visibilitychange", onBackInView);
    window.removeEventListener("focus", onBackInView);
  };

  navigator.permissions
    .query({ name: "geolocation" })
    .then((status) => {
      if (stopped) return;
      permission = status;
      status.addEventListener("change", onPermissionChange);
      openWatch();
    })
    .catch(() => {
      // A browser that cannot say: the hint under the field still retries on tap.
    });
  document.addEventListener("visibilitychange", onBackInView);
  window.addEventListener("focus", onBackInView);

  return stop;
}

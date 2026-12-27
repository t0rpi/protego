/**
 * How the installed app talks to the real map.
 *
 * In a browser the app draws Google's map itself. The installed app
 * has no map of its own, so it shows that same browser map inside a
 * frame (a WebView that opens the web app's `/map-frame` page). The two
 * sides are different programs, possibly of different ages (the page is
 * always the newest, the installed app is whatever the phone has), so
 * what they say to each other is written down here, once, with a
 * version number, and both sides read it with the same functions.
 *
 * The app tells the frame what to draw; the frame tells the app what
 * the person did with the map. Nothing else crosses: the frame page
 * signs nobody in and reads nothing from the server.
 */

export const MAP_FRAME_VERSION = 1 as const;

/** Which of the two maps the frame draws. */
export type MapFrameKind = "map" | "pickup";

/** What the app sends: the kind of map and its inputs, exactly as the map component takes them. */
export interface MapFrameOrder {
  v: typeof MAP_FRAME_VERSION;
  kind: MapFrameKind;
  props: Record<string, unknown>;
}

/** What the frame reports back. */
export type MapFrameEvent =
  | { type: "ready" }
  | { type: "available"; value: boolean }
  | { type: "markerPress"; id: string }
  | { type: "moveStart" }
  | { type: "centerChange"; lat: number; lng: number }
  | { type: "myLocationPress" }
  | { type: "adjustPickupPress" };

/** The app's side: an order as the text that is handed to the frame. Functions among the inputs are left out. */
export function writeMapFrameOrder(kind: MapFrameKind, props: Record<string, unknown>): string {
  const plain: Record<string, unknown> = {};
  for (const [name, value] of Object.entries(props)) {
    if (typeof value !== "function" && value !== undefined) plain[name] = value;
  }
  const order: MapFrameOrder = { v: MAP_FRAME_VERSION, kind, props: plain };
  return JSON.stringify(order);
}

/** The frame's side: the order in a text, or null when the text is not one this page understands. */
export function readMapFrameOrder(text: unknown): MapFrameOrder | null {
  const parsed = parse(text);
  if (!parsed || parsed.v !== MAP_FRAME_VERSION) return null;
  if (parsed.kind !== "map" && parsed.kind !== "pickup") return null;
  if (typeof parsed.props !== "object" || parsed.props === null || Array.isArray(parsed.props))
    return null;
  return {
    v: MAP_FRAME_VERSION,
    kind: parsed.kind,
    props: parsed.props as Record<string, unknown>,
  };
}

/** The frame's side: an event as text. */
export function writeMapFrameEvent(event: MapFrameEvent): string {
  return JSON.stringify({ v: MAP_FRAME_VERSION, ...event });
}

/**
 * The app's side: the event in a text, or null. Anything can arrive
 * from a web page, so every field is checked before it is believed.
 */
export function readMapFrameEvent(text: unknown): MapFrameEvent | null {
  const parsed = parse(text);
  if (!parsed || parsed.v !== MAP_FRAME_VERSION) return null;
  switch (parsed.type) {
    case "ready":
    case "moveStart":
    case "myLocationPress":
    case "adjustPickupPress":
      return { type: parsed.type };
    case "available":
      return typeof parsed.value === "boolean" ? { type: "available", value: parsed.value } : null;
    case "markerPress":
      return typeof parsed.id === "string" && parsed.id.length > 0 && parsed.id.length <= 200
        ? { type: "markerPress", id: parsed.id }
        : null;
    case "centerChange": {
      const { lat, lng } = parsed;
      if (typeof lat !== "number" || typeof lng !== "number") return null;
      if (
        !Number.isFinite(lat) ||
        !Number.isFinite(lng) ||
        Math.abs(lat) > 90 ||
        Math.abs(lng) > 180
      )
        return null;
      return { type: "centerChange", lat, lng };
    }
    default:
      return null;
  }
}

function parse(text: unknown): Record<string, unknown> | null {
  if (typeof text !== "string" || text.length === 0 || text.length > 200_000) return null;
  try {
    const value: unknown = JSON.parse(text);
    return typeof value === "object" && value !== null && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

/**
 * Whether the frame may go to an address. Only pages of the web app
 * itself: a link on the map (Google's terms, its logo) must not turn
 * the frame into a browser inside the app.
 */
export function isMapFrameAddress(frameUrl: string, address: string): boolean {
  try {
    const frame = new URL(frameUrl);
    const target = new URL(address);
    return (
      target.protocol === "https:" &&
      target.host === frame.host &&
      target.pathname === frame.pathname
    );
  } catch {
    return false;
  }
}

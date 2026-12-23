/// <reference lib="dom" />
/// <reference types="google.maps" />
import { decodePolyline, type LatLng, type MapMarker, type MapMarkerKind } from "@protego/domain";

/**
 * The real map (Google Maps, in a browser), behind the same contract as
 * the schematic one: markers and an optional route. Plain DOM and no
 * framework, so the mobile app's web build and the dispatcher console
 * share it.
 *
 * Decisions (registry, "Harta reală", approved 2026-12-06):
 * - the drawn map by default, in the app's dark colours; satellite is a
 *   button, because it reads badly at night and costs data;
 * - the route in gold; pickup, destination, agent and SOS as the same
 *   marks the schematic map used;
 * - one map load per screen (that is what Google bills): the map is
 *   created once and updated in place.
 *
 * Markers are drawn as page elements laid over the map (OverlayView),
 * not with Google's marker classes: the old one is deprecated and the
 * new one needs a paid-for map configuration we do not have.
 */

const GOLD_HI = "#E6C868";
const DANGER = "#E5484D";
const WARN = "#DE8B3F";
const PLACE = "#FFFFFF";
const INK = "#0B0C0E";

/** The app's dark palette on Google's drawn map. Not used on satellite. */
const DARK_STYLE: google.maps.MapTypeStyle[] = [
  { elementType: "geometry", stylers: [{ color: "#15171B" }] },
  { elementType: "labels.text.fill", stylers: [{ color: "#9AA0A8" }] },
  { elementType: "labels.text.stroke", stylers: [{ color: INK }] },
  { elementType: "labels.icon", stylers: [{ visibility: "off" }] },
  { featureType: "administrative", elementType: "geometry", stylers: [{ color: "#272B32" }] },
  { featureType: "administrative.land_parcel", stylers: [{ visibility: "off" }] },
  { featureType: "poi", stylers: [{ visibility: "off" }] },
  { featureType: "poi.park", elementType: "geometry", stylers: [{ visibility: "on" }, { color: "#131A16" }] },
  { featureType: "road", elementType: "geometry", stylers: [{ color: "#2A2E36" }] },
  { featureType: "road", elementType: "geometry.stroke", stylers: [{ color: "#1B1E23" }] },
  { featureType: "road.highway", elementType: "geometry", stylers: [{ color: "#3A3F48" }] },
  { featureType: "road.local", elementType: "labels.text.fill", stylers: [{ color: "#6B6E76" }] },
  { featureType: "transit", stylers: [{ visibility: "off" }] },
  { featureType: "water", elementType: "geometry", stylers: [{ color: "#0A0F14" }] },
  { featureType: "water", elementType: "labels.text.fill", stylers: [{ color: "#3A3F48" }] },
];

/** Oradea, the pilot city: where an empty map looks. */
const DEFAULT_CENTER: LatLng = { lat: 47.0722, lng: 21.9211 };

type MapsApi = typeof google.maps;

let loading: Promise<MapsApi> | null = null;
let authFailed = false;
const authFailureListeners = new Set<() => void>();

/**
 * Loads Google's map script once per page. Rejects when the script
 * cannot be fetched; a key Google refuses is reported separately, by
 * onMapsAuthFailure(), because Google reports it after the script has
 * loaded.
 */
export function loadGoogleMaps(browserKey: string): Promise<MapsApi> {
  if (typeof window === "undefined" || typeof document === "undefined") {
    return Promise.reject(new Error("the map needs a browser"));
  }
  if (loading) return loading;

  loading = new Promise<MapsApi>((resolve, reject) => {
    const hooks = window as unknown as Record<string, unknown>;
    hooks.__protegoMapsReady = () => resolve(google.maps);
    // Google calls this, by this exact name, when it refuses the key
    // (wrong address, service not enabled, limit reached).
    hooks.gm_authFailure = () => {
      authFailed = true;
      authFailureListeners.forEach((listener) => listener());
    };

    const script = document.createElement("script");
    script.async = true;
    script.src =
      "https://maps.googleapis.com/maps/api/js" +
      `?key=${encodeURIComponent(browserKey)}` +
      "&v=weekly&loading=async&language=ro&region=RO&callback=__protegoMapsReady";
    script.onerror = () => {
      loading = null;
      reject(new Error("the map script could not be loaded"));
    };
    document.head.appendChild(script);
  });
  return loading;
}

/** Calls back when Google refuses the key; at once if it already has. Returns the way to stop listening. */
export function onMapsAuthFailure(listener: () => void): () => void {
  if (authFailed) listener();
  authFailureListeners.add(listener);
  return () => {
    authFailureListeners.delete(listener);
  };
}

export interface ProtegoMapData {
  markers: MapMarker[];
  /** Google encoded polyline, as route-distance returns it. */
  encodedPolyline?: string | null;
  /** Where to look when there is nothing to show yet. */
  center?: LatLng;
}

export interface ProtegoMapController {
  update(data: ProtegoMapData): void;
  setSatellite(on: boolean): void;
  /** One step closer (+1) or further (-1): our own buttons, not Google's. */
  zoomBy(steps: number): void;
  destroy(): void;
}

interface MarkerOverlay {
  setPosition(position: LatLng): void;
  remove(): void;
}

// The two ways an agent on the way is drawn: plain shapes of our own,
// on a 24-unit grid, filled in the app's ink colour.
const AGENT_GLYPH: Record<"car" | "person", string> = {
  car:
    '<path d="M5 11l1.6-4.2A2 2 0 0 1 8.5 5.5h7a2 2 0 0 1 1.9 1.3L19 11v6.5a1 1 0 0 1-1 1h-1a1 1 0 0 1-1-1V17H8v.5a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1z"/>',
  person: '<circle cx="12" cy="7.5" r="3.5"/><path d="M5 20c0-3.9 3.1-7 7-7s7 3.1 7 7z"/>',
};

/**
 * Who is who, by colour (founder, 2026-12-23: the agent and the client
 * were two shades of gold, and nothing told a waiting mission apart):
 * gold is the agent; white is a place of the client's, round where they
 * meet and square where they are going; an amber ring is a mission
 * still waiting for an agent; red is an alert and nothing else.
 */
function markerElement(
  kind: MapMarkerKind,
  label: string | undefined,
  icon?: "car" | "person",
  caption?: string
): HTMLDivElement {
  const live = kind === "agent" || kind === "sos";
  const waiting = kind === "mission";
  const color = kind === "sos" ? DANGER : kind === "agent" ? GOLD_HI : waiting ? WARN : PLACE;
  const glyph = kind === "agent" && icon ? AGENT_GLYPH[icon] : null;
  const size = glyph ? 28 : live || waiting ? 18 : 16;

  const wrap = document.createElement("div");
  wrap.style.cssText = "position:absolute;width:0;height:0;";
  wrap.setAttribute("role", "img");
  wrap.setAttribute("aria-label", label ?? kind);
  if (label) wrap.title = label;

  if (live) {
    const halo = document.createElement("div");
    halo.style.cssText =
      `position:absolute;left:${-size}px;top:${-size}px;width:${size * 2}px;height:${size * 2}px;` +
      `border-radius:50%;background:${color};opacity:.22;`;
    wrap.appendChild(halo);
  }

  const pin = document.createElement("div");
  pin.style.cssText =
    `position:absolute;left:${-size / 2}px;top:${-size / 2}px;width:${size}px;height:${size}px;` +
    (waiting
      ? `background:${INK};border:4px solid ${color};`
      : `background:${color};border:2px solid ${INK};`) +
    `box-sizing:border-box;` +
    `border-radius:${kind === "destination" ? "3px" : "50%"};box-shadow:0 1px 4px rgba(0,0,0,.6);`;
  if (glyph) {
    // A car or a person inside the mark, so the client sees at a glance
    // who is coming and how.
    pin.style.display = "flex";
    pin.style.alignItems = "center";
    pin.style.justifyContent = "center";
    pin.innerHTML = `<svg viewBox="0 0 24 24" width="16" height="16" fill="${INK}" aria-hidden="true">${glyph}</svg>`;
  }
  wrap.appendChild(pin);

  if (caption) {
    const text = document.createElement("div");
    text.textContent = caption;
    text.style.cssText =
      `position:absolute;left:0;top:${size / 2 + 4}px;transform:translateX(-50%);white-space:nowrap;` +
      `padding:1px 7px;border-radius:9px;background:rgba(11,12,14,.86);color:#fff;` +
      `font:600 11px/1.5 Manrope,system-ui,sans-serif;pointer-events:none;`;
    wrap.appendChild(text);
  }
  return wrap;
}

/**
 * Marks drawn as page elements over a map. The overlay class can only
 * be defined once Google's script is here, so this returns a function
 * that puts one mark on `map`.
 */
function htmlMarkers(
  maps: MapsApi,
  map: google.maps.Map,
  onMarkerPress?: (marker: MapMarker) => void
): (marker: MapMarker) => MarkerOverlay {
  class HtmlMarker extends maps.OverlayView implements MarkerOverlay {
    private position: google.maps.LatLng;
    private readonly element: HTMLDivElement;

    constructor(marker: MapMarker) {
      super();
      this.position = new maps.LatLng(marker.lat, marker.lng);
      this.element = markerElement(marker.kind, marker.label, marker.icon, marker.caption);
      if (onMarkerPress) {
        this.element.style.cursor = "pointer";
        this.element.setAttribute("role", "button");
        // A mark is small; what is pressed is a square a finger or a
        // pointer can hit.
        const target = document.createElement("div");
        target.style.cssText = "position:absolute;left:-18px;top:-18px;width:36px;height:36px;border-radius:50%;";
        this.element.insertBefore(target, this.element.firstChild);
        this.element.addEventListener("click", (event) => {
          event.stopPropagation();
          onMarkerPress(marker);
        });
      }
      this.setMap(map);
    }

    override onAdd(): void {
      this.getPanes()?.overlayMouseTarget.appendChild(this.element);
    }

    override draw(): void {
      const point = this.getProjection()?.fromLatLngToDivPixel(this.position);
      if (!point) return;
      this.element.style.left = `${point.x}px`;
      this.element.style.top = `${point.y}px`;
    }

    override onRemove(): void {
      this.element.remove();
    }

    setPosition(position: LatLng): void {
      this.position = new maps.LatLng(position.lat, position.lng);
      this.draw();
    }

    remove(): void {
      this.setMap(null);
    }
  }

  return (marker) => new HtmlMarker(marker);
}

export function createProtegoMap(
  maps: MapsApi,
  container: HTMLElement,
  options: { onMarkerPress?: (marker: MapMarker) => void } = {}
): ProtegoMapController {
  const map = new maps.Map(container, {
    center: DEFAULT_CENTER,
    zoom: 13,
    minZoom: 5,
    maxZoom: 19,
    styles: DARK_STYLE,
    backgroundColor: "#101216",
    // No Google controls at all: its zoom buttons are white boxes that
    // cannot be given the app's colours. The screen draws its own.
    disableDefaultUI: true,
    clickableIcons: false,
    keyboardShortcuts: false,
    // Inside a scrolling screen: one finger scrolls the page, two move
    // the map. Google shows the hint itself.
    gestureHandling: "cooperative",
  });

  const addMarker = htmlMarkers(maps, map, options.onMarkerPress);

  const overlays = new Map<string, { kind: string; overlay: MarkerOverlay }>();
  let route: google.maps.Polyline | null = null;
  let routeKey = "";
  let framedFor = "";

  function frame(points: LatLng[], fallback: LatLng | undefined): void {
    if (points.length === 0) {
      map.setCenter(fallback ?? DEFAULT_CENTER);
      map.setZoom(13);
      return;
    }
    if (points.length === 1) {
      const only = points[0] as LatLng;
      map.setCenter(only);
      map.setZoom(15);
      return;
    }
    const bounds = new maps.LatLngBounds();
    points.forEach((point) => bounds.extend(point));
    map.fitBounds(bounds, 40);
  }

  return {
    update(data: ProtegoMapData): void {
      const path = data.encodedPolyline ? decodePolyline(data.encodedPolyline) : [];

      // Markers: move the ones that stay, add the new, drop the gone.
      const seen = new Set<string>();
      for (const marker of data.markers) {
        seen.add(marker.id);
        const existing = overlays.get(marker.id);
        const drawnAs = `${marker.kind}:${marker.icon ?? ""}:${marker.caption ?? ""}:${marker.label ?? ""}`;
        if (existing && existing.kind === drawnAs) {
          existing.overlay.setPosition(marker);
        } else {
          existing?.overlay.remove();
          overlays.set(marker.id, { kind: drawnAs, overlay: addMarker(marker) });
        }
      }
      for (const [id, entry] of overlays) {
        if (!seen.has(id)) {
          entry.overlay.remove();
          overlays.delete(id);
        }
      }

      // The route: redrawn only when it is a different route.
      const nextRouteKey = data.encodedPolyline ?? "";
      if (nextRouteKey !== routeKey) {
        routeKey = nextRouteKey;
        route?.setMap(null);
        route =
          path.length > 1
            ? new maps.Polyline({ map, path, strokeColor: GOLD_HI, strokeOpacity: 0.95, strokeWeight: 4, clickable: false })
            : null;
      }

      // The view is set when WHAT is shown changes (a marker appears or
      // goes, another route), not on every position update: a person
      // who moved the map keeps their view while the agent moves. If the
      // agent leaves the visible area, the view follows.
      const signature = `${data.markers.map((marker) => `${marker.id}:${marker.kind}`).sort().join("|")}#${routeKey.length}`;
      const points: LatLng[] = [...data.markers.map((marker) => ({ lat: marker.lat, lng: marker.lng })), ...path];
      if (signature !== framedFor) {
        framedFor = signature;
        frame(points, data.center);
      } else {
        const visible = map.getBounds();
        const moving = data.markers.find((marker) => marker.kind === "agent" || marker.kind === "sos");
        if (visible && moving && !visible.contains(moving)) frame(points, data.center);
      }
    },

    setSatellite(on: boolean): void {
      map.setMapTypeId(on ? "hybrid" : "roadmap");
    },

    zoomBy(steps: number): void {
      map.setZoom((map.getZoom() ?? 13) + steps);
    },

    destroy(): void {
      for (const entry of overlays.values()) entry.overlay.remove();
      overlays.clear();
      route?.setMap(null);
      route = null;
      maps.event.clearInstanceListeners(map);
      container.replaceChildren();
    },
  };
}

/* ------------------------------------------------------------------ */
/* The picker: a map the person moves under a fixed pin to say where   */
/* they are picked up (founder, 2026-12-06: "like Uber and Bolt").     */
/* ------------------------------------------------------------------ */

export interface PickerMapController {
  /** Moves the map so that the pin points at this place, zooming in to `closeUpZoom` when it is further out. */
  setCenter(point: LatLng, closeUpZoom?: number): void;
  /** Where the pin points now. */
  getCenter(): LatLng;
  /** The person's own position, drawn apart from the pin, with how sure the phone is. */
  setOwnPosition(position: { lat: number; lng: number; accuracyMeters?: number | null } | null): void;
  /**
   * Shows the way from the pickup to the destination and frames both,
   * or (null) takes it away again. While a route is shown the map is
   * for looking, not for choosing: the screen hides its pin and the
   * move callbacks stay silent.
   */
  setRoute(route: PickerRoute | null): void;
  setSatellite(on: boolean): void;
  zoomBy(steps: number): void;
  destroy(): void;
}

export interface PickerRoute {
  origin: LatLng;
  destination: LatLng;
  /** Google encoded polyline, as route-distance returns it; without one only the two ends are marked. */
  encodedPolyline?: string | null;
  labels?: { origin?: string; destination?: string };
}

const OWN_POSITION = "#4C8DFF";

/**
 * A map for choosing a point. The pin itself is not on the map: the
 * screen draws it fixed in the middle and the map slides under it, so
 * "where the pin is" is simply the map's centre.
 *
 * One finger moves this map (it is the whole point of it), unlike the
 * maps that only show a mission, which leave one finger to the page.
 *
 * Moving and zooming cost nothing; Google bills the creation of the
 * map. The address under the pin is NOT looked up here: the screen asks
 * for it once, when the person confirms the place.
 */
export function createPickerMap(
  maps: MapsApi,
  container: HTMLElement,
  options: {
    center?: LatLng | null;
    zoom?: number;
    /** The person started dragging: whatever was confirmed is now stale. */
    onMoveStart?: () => void;
    /** The map came to rest; the pin now points here. */
    onMoveEnd?: (center: LatLng) => void;
  } = {}
): PickerMapController {
  const map = new maps.Map(container, {
    center: options.center ?? DEFAULT_CENTER,
    zoom: options.zoom ?? (options.center ? 17 : 13),
    minZoom: 5,
    maxZoom: 20,
    styles: DARK_STYLE,
    backgroundColor: "#101216",
    disableDefaultUI: true,
    clickableIcons: false,
    keyboardShortcuts: false,
    gestureHandling: "greedy",
    // On a laptop the wheel belongs to the page: over a map this tall,
    // a wheel that zooms traps whoever is scrolling down the form. The
    // + and - buttons zoom.
    scrollwheel: false,
  });

  let ownDot: google.maps.Circle | null = null;
  let ownAccuracy: google.maps.Circle | null = null;

  const addMarker = htmlMarkers(maps, map);
  let routeShown = false;
  let routeLine: google.maps.Polyline | null = null;
  let routeEnds: MarkerOverlay[] = [];

  const clearRoute = (): void => {
    routeLine?.setMap(null);
    routeLine = null;
    routeEnds.forEach((end) => end.remove());
    routeEnds = [];
  };

  const readCenter = (): LatLng => {
    const center = map.getCenter();
    return center ? { lat: center.lat(), lng: center.lng() } : (options.center ?? DEFAULT_CENTER);
  };

  // With a route on it the map's centre is not the pickup any more:
  // moving it then says nothing about where the client is picked up.
  const dragListener = map.addListener("dragstart", () => {
    if (!routeShown) options.onMoveStart?.();
  });
  const idleListener = map.addListener("idle", () => {
    if (!routeShown) options.onMoveEnd?.(readCenter());
  });

  return {
    setCenter(point: LatLng, closeUpZoom?: number): void {
      map.setCenter(new maps.LatLng(point.lat, point.lng));
      // Only ever closer: someone already zoomed in on a doorway is not
      // pulled back out by a jump.
      if (typeof closeUpZoom === "number" && (map.getZoom() ?? 0) < closeUpZoom) map.setZoom(closeUpZoom);
    },

    getCenter: readCenter,

    setRoute(next: PickerRoute | null): void {
      clearRoute();
      routeShown = next !== null;
      if (!next) return;

      const path = next.encodedPolyline ? decodePolyline(next.encodedPolyline) : [];
      if (path.length > 1) {
        routeLine = new maps.Polyline({
          map,
          path,
          strokeColor: GOLD_HI,
          strokeOpacity: 0.95,
          strokeWeight: 4,
          clickable: false,
        });
      }
      routeEnds = [
        addMarker({ id: "origin", kind: "origin", label: next.labels?.origin, ...next.origin }),
        addMarker({ id: "destination", kind: "destination", label: next.labels?.destination, ...next.destination }),
      ];

      const bounds = new maps.LatLngBounds();
      [next.origin, next.destination, ...path].forEach((point) => bounds.extend(point));
      map.fitBounds(bounds, 40);
    },

    setOwnPosition(position): void {
      if (!position) {
        ownDot?.setMap(null);
        ownAccuracy?.setMap(null);
        ownDot = null;
        ownAccuracy = null;
        return;
      }
      const centre = new maps.LatLng(position.lat, position.lng);
      const accuracy = Math.min(Math.max(position.accuracyMeters ?? 0, 0), 500);
      if (!ownAccuracy) {
        ownAccuracy = new maps.Circle({
          map,
          clickable: false,
          strokeColor: OWN_POSITION,
          strokeOpacity: 0.5,
          strokeWeight: 1,
          fillColor: OWN_POSITION,
          fillOpacity: 0.12,
        });
        ownDot = new maps.Circle({
          map,
          clickable: false,
          strokeColor: "#FFFFFF",
          strokeOpacity: 1,
          strokeWeight: 2,
          fillColor: OWN_POSITION,
          fillOpacity: 1,
          zIndex: 2,
        });
      }
      ownAccuracy.setCenter(centre);
      ownAccuracy.setRadius(accuracy);
      ownDot?.setCenter(centre);
      // A few metres across: a dot at street zoom, a speck further out.
      ownDot?.setRadius(3);
    },

    setSatellite(on: boolean): void {
      map.setMapTypeId(on ? "hybrid" : "roadmap");
    },

    zoomBy(steps: number): void {
      map.setZoom((map.getZoom() ?? 13) + steps);
    },

    destroy(): void {
      dragListener.remove();
      idleListener.remove();
      clearRoute();
      ownDot?.setMap(null);
      ownAccuracy?.setMap(null);
      maps.event.clearInstanceListeners(map);
      container.replaceChildren();
    },
  };
}

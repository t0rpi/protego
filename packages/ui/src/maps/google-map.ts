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

const GOLD = "#C9A227";
const GOLD_HI = "#E6C868";
const DANGER = "#E5484D";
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

function markerElement(kind: MapMarkerKind, label: string | undefined): HTMLDivElement {
  const live = kind === "agent" || kind === "sos";
  const color = kind === "sos" ? DANGER : kind === "agent" ? GOLD_HI : GOLD;
  const size = live ? 18 : 14;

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
    `background:${color};border:2px solid ${INK};box-sizing:border-box;` +
    `border-radius:${kind === "destination" ? "3px" : "50%"};box-shadow:0 1px 4px rgba(0,0,0,.6);`;
  wrap.appendChild(pin);
  return wrap;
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

  // The overlay class can only be defined once Google's script is here.
  class HtmlMarker extends maps.OverlayView implements MarkerOverlay {
    private position: google.maps.LatLng;
    private readonly element: HTMLDivElement;

    constructor(marker: MapMarker) {
      super();
      this.position = new maps.LatLng(marker.lat, marker.lng);
      this.element = markerElement(marker.kind, marker.label);
      if (options.onMarkerPress) {
        this.element.style.cursor = "pointer";
        this.element.addEventListener("click", (event) => {
          event.stopPropagation();
          options.onMarkerPress?.(marker);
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

  const overlays = new Map<string, { kind: MapMarkerKind; overlay: HtmlMarker }>();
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
        if (existing && existing.kind === marker.kind) {
          existing.overlay.setPosition(marker);
        } else {
          existing?.overlay.remove();
          overlays.set(marker.id, { kind: marker.kind, overlay: new HtmlMarker(marker) });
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

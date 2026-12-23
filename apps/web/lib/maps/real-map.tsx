"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import type { MapMarker } from "@protego/domain";
import {
  createProtegoMap,
  loadGoogleMaps,
  onMapsAuthFailure,
  type ProtegoMapController,
} from "@protego/ui/google-map";

/**
 * The browser key the real map is loaded with. A browser key is visible
 * in the page by its nature; on Google's side it only works from our
 * own addresses, only for drawing the map, under a daily limit. It is
 * not the server key that looks up addresses and routes.
 */
const BROWSER_KEY = (process.env.NEXT_PUBLIC_GOOGLE_MAPS_BROWSER_KEY ?? "").trim();

/**
 * Google's map for the console, with the same marks as the schematic
 * one. `fallback` is drawn instead when there is no key, when Google's
 * script cannot be fetched, or when Google refuses the key: the
 * dispatcher is never left with a grey box.
 *
 * Created once and updated in place (Google bills each creation).
 */
export function RealMap({
  markers,
  encodedPolyline,
  height,
  emptyNote,
  fallback,
  onMarkerPress,
}: {
  markers: MapMarker[];
  encodedPolyline?: string | null;
  height: number;
  /** Shown over the map while there is nothing to mark on it. */
  emptyNote?: string;
  fallback: ReactNode;
  /** A press on a mark. With it, the marks are buttons. */
  onMarkerPress?: (marker: MapMarker) => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const controller = useRef<ProtegoMapController | null>(null);
  // The map is made once; what a press does is read when it happens.
  const press = useRef(onMarkerPress);
  useEffect(() => {
    press.current = onMarkerPress;
  });
  const pressable = Boolean(onMarkerPress);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  const [satellite, setSatellite] = useState(false);

  useEffect(() => {
    if (!BROWSER_KEY) return;
    let cancelled = false;
    const stopListening = onMapsAuthFailure(() => {
      controller.current?.destroy();
      controller.current = null;
      setFailed(true);
    });

    loadGoogleMaps(BROWSER_KEY)
      .then((maps) => {
        if (cancelled || !host.current) return;
        controller.current = createProtegoMap(
          maps,
          host.current,
          pressable ? { onMarkerPress: (marker) => press.current?.(marker) } : {}
        );
        setReady(true);
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });

    return () => {
      cancelled = true;
      stopListening();
      controller.current?.destroy();
      controller.current = null;
    };
  }, [pressable]);

  // Every render hands the map what to show; the controller only touches
  // what changed.
  useEffect(() => {
    if (!ready) return;
    controller.current?.update({ markers, encodedPolyline });
  });

  useEffect(() => {
    if (!ready) return;
    controller.current?.setSatellite(satellite);
  }, [ready, satellite]);

  if (!BROWSER_KEY || failed) return <>{fallback}</>;

  return (
    <div className="relative w-full overflow-hidden rounded-lg" style={{ height, backgroundColor: "#101216" }}>
      <div ref={host} className="absolute inset-0" />
      {ready ? (
        <button
          type="button"
          onClick={() => setSatellite((value) => !value)}
          className="absolute left-2.5 top-2.5 rounded-full border border-[var(--border)] bg-[rgba(11,12,14,0.86)] px-3 py-1.5 text-xs font-bold text-[var(--text-primary)]"
        >
          {satellite ? "Hartă" : "Satelit"}
        </button>
      ) : null}
      {/* Our own zoom buttons: Google's are white boxes on a dark map. */}
      {ready ? (
        <div className="absolute bottom-7 right-2.5 flex flex-col gap-1.5">
          {(
            [
              ["+", 1, "Mărește harta"],
              ["−", -1, "Micșorează harta"],
            ] as const
          ).map(([sign, steps, label]) => (
            <button
              key={sign}
              type="button"
              aria-label={label}
              title={label}
              onClick={() => controller.current?.zoomBy(steps)}
              className="flex h-9 w-9 items-center justify-center rounded-md border border-[var(--border)] bg-[rgba(11,12,14,0.86)] text-lg font-bold leading-none text-[var(--text-primary)]"
            >
              {sign}
            </button>
          ))}
        </div>
      ) : null}
      {ready && markers.length === 0 && emptyNote ? (
        <p className="pointer-events-none absolute inset-x-0 bottom-7 mx-auto w-fit max-w-[90%] whitespace-pre-line rounded-md bg-[rgba(11,12,14,0.86)] px-3 py-1.5 text-center text-xs text-[var(--text-secondary)]">
          {emptyNote}
        </p>
      ) : null}
    </div>
  );
}

import { useEffect, useRef, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { getMapsBrowserKey } from "../maps/config";
import {
  createProtegoMap,
  loadGoogleMaps,
  onMapsAuthFailure,
  type ProtegoMapController,
} from "../maps/google-map";
import { tokens } from "../tokens";
import { ui } from "../typography";
import { MapSchematic, type MapProps } from "./MapSchematic";

export type { MapProps } from "./MapSchematic";
export type { MapMarker, MapMarkerKind } from "@protego/domain";

/**
 * The Map slot in a browser: Google's map, in the app's dark colours,
 * with the same marks and the same props as the schematic one.
 *
 * It falls back to the schematic map, silently, when there is no key
 * (a build without one), when Google's script cannot be fetched, or
 * when Google refuses the key. A screen is never left with a grey box.
 *
 * The map is created once per screen and then updated in place: Google
 * bills each creation, not the moving around.
 */
export function Map(props: MapProps) {
  const { center, markers, encodedPolyline, onMarkerPress, height = 200, labels } = props;
  const browserKey = getMapsBrowserKey();
  const host = useRef<View>(null);
  const controller = useRef<ProtegoMapController | null>(null);
  const press = useRef(onMarkerPress);
  const pressable = Boolean(onMarkerPress);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  const [satellite, setSatellite] = useState(false);

  useEffect(() => {
    press.current = onMarkerPress;
  }, [onMarkerPress]);

  useEffect(() => {
    if (!browserKey) return;
    let cancelled = false;
    const stopListening = onMapsAuthFailure(() => {
      controller.current?.destroy();
      controller.current = null;
      setFailed(true);
    });

    loadGoogleMaps(browserKey)
      .then((maps) => {
        const node = host.current as unknown as HTMLElement | null;
        if (cancelled || !node) return;
        // Marks are buttons only on a screen that does something with a
        // press; elsewhere they are pictures with a name.
        controller.current = createProtegoMap(
          maps,
          node,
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
  }, [browserKey, pressable]);

  // Every render hands the map what to show; the controller only touches
  // what changed.
  useEffect(() => {
    if (!ready) return;
    controller.current?.update({ markers, encodedPolyline, center });
  });

  useEffect(() => {
    if (!ready) return;
    controller.current?.setSatellite(satellite);
  }, [ready, satellite]);

  if (!browserKey || failed) {
    return <MapSchematic {...props} />;
  }

  return (
    <View style={[styles.container, { height }]}>
      <View ref={host} style={StyleSheet.absoluteFill} />
      {ready && labels ? (
        <Pressable
          style={styles.toggle}
          onPress={() => setSatellite((value) => !value)}
          accessibilityRole="button"
          accessibilityLabel={satellite ? labels.map : labels.satellite}
        >
          <Text style={styles.toggleText}>{satellite ? labels.map : labels.satellite}</Text>
        </Pressable>
      ) : null}
      {/* Our own zoom buttons, in the app's colours. With one finger
          scrolling the page, a phone has no other obvious way to zoom. */}
      {ready ? (
        <View style={styles.zoom}>
          <Pressable
            style={styles.zoomButton}
            onPress={() => controller.current?.zoomBy(1)}
            accessibilityRole="button"
            accessibilityLabel={labels?.zoomIn ?? "+"}
          >
            <Text style={styles.zoomText}>+</Text>
          </Pressable>
          <Pressable
            style={styles.zoomButton}
            onPress={() => controller.current?.zoomBy(-1)}
            accessibilityRole="button"
            accessibilityLabel={labels?.zoomOut ?? "−"}
          >
            <Text style={styles.zoomText}>−</Text>
          </Pressable>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    width: "100%",
    backgroundColor: "#101216",
    borderRadius: tokens.radius.lg,
    overflow: "hidden",
    position: "relative",
  },
  toggle: {
    position: "absolute",
    top: 10,
    left: 10,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: tokens.radius.pill,
    backgroundColor: "rgba(11,12,14,0.86)",
    borderWidth: tokens.border.width,
    borderColor: tokens.color.base.line,
  },
  toggleText: {
    ...ui(700),
    fontSize: 12,
    color: tokens.color.base.paper,
  },
  zoom: {
    position: "absolute",
    right: 10,
    bottom: 26,
    gap: 6,
  },
  zoomButton: {
    width: 36,
    height: 36,
    borderRadius: tokens.radius.md,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(11,12,14,0.86)",
    borderWidth: tokens.border.width,
    borderColor: tokens.color.base.line,
  },
  zoomText: {
    ...ui(700),
    fontSize: 18,
    lineHeight: 20,
    color: tokens.color.base.paper,
  },
});

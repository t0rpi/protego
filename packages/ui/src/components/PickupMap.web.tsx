import { useEffect, useRef, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { getMapsBrowserKey } from "../maps/config";
import { createPickerMap, loadGoogleMaps, onMapsAuthFailure, type PickerMapController } from "../maps/google-map";
import { tokens } from "../tokens";
import { ui } from "../typography";
import type { PickupMapProps } from "./PickupMap";

export type { PickupMapProps } from "./PickupMap";

/**
 * The map on which the client says where they are picked up: it slides
 * under a pin fixed in the middle, as in the ride apps people know.
 *
 * Nothing is looked up while it moves. The screen that uses it asks for
 * the address once, when the person confirms the place.
 *
 * Once the destination is known too, the same map shows the way there
 * (`route`) and the pin steps aside; "move the pickup" brings it back.
 *
 * When the real map cannot be shown (no key in this build, Google's
 * script unreachable, the key refused) it draws nothing and says so
 * through onAvailabilityChange, and the screen falls back to the
 * address field alone.
 */
export function PickupMap(props: PickupMapProps) {
  const { height = 280, initialCenter, moveTo, ownPosition, route, labels } = props;
  const browserKey = getMapsBrowserKey();
  const host = useRef<View>(null);
  const controller = useRef<PickerMapController | null>(null);
  const callbacks = useRef(props);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  const [satellite, setSatellite] = useState(false);
  const firstCenter = useRef(initialCenter ?? null);

  useEffect(() => {
    callbacks.current = props;
  });

  useEffect(() => {
    if (!browserKey) {
      callbacks.current.onAvailabilityChange?.(false);
      return;
    }
    let cancelled = false;
    const stopListening = onMapsAuthFailure(() => {
      controller.current?.destroy();
      controller.current = null;
      setFailed(true);
      callbacks.current.onAvailabilityChange?.(false);
    });

    loadGoogleMaps(browserKey)
      .then((maps) => {
        const node = host.current as unknown as HTMLElement | null;
        if (cancelled || !node) return;
        controller.current = createPickerMap(maps, node, {
          center: firstCenter.current,
          onMoveStart: () => callbacks.current.onMoveStart?.(),
          onMoveEnd: (center) => callbacks.current.onCenterChange?.(center),
        });
        setReady(true);
        callbacks.current.onAvailabilityChange?.(true);
      })
      .catch(() => {
        if (cancelled) return;
        setFailed(true);
        callbacks.current.onAvailabilityChange?.(false);
      });

    return () => {
      cancelled = true;
      stopListening();
      controller.current?.destroy();
      controller.current = null;
    };
  }, [browserKey]);

  // The route, on this same map: one map on the screen, and one map
  // load to pay for, instead of a second map under the destination.
  const showsRoute = route !== null && route !== undefined;

  const moveKey = moveTo?.key;
  const moveLat = moveTo?.lat;
  const moveLng = moveTo?.lng;
  useEffect(() => {
    // While the route is shown the map frames the whole way: a jump to
    // the pickup waits until the pin is back, and happens then.
    if (!ready || showsRoute || moveKey === undefined || moveLat === undefined || moveLng === undefined) return;
    controller.current?.setCenter({ lat: moveLat, lng: moveLng }, 17);
  }, [ready, showsRoute, moveKey, moveLat, moveLng]);

  const ownLat = ownPosition?.lat;
  const ownLng = ownPosition?.lng;
  const ownAccuracy = ownPosition?.accuracyMeters ?? null;
  useEffect(() => {
    if (!ready) return;
    controller.current?.setOwnPosition(
      ownLat === undefined || ownLng === undefined ? null : { lat: ownLat, lng: ownLng, accuracyMeters: ownAccuracy }
    );
  }, [ready, ownLat, ownLng, ownAccuracy]);

  useEffect(() => {
    if (!ready) return;
    controller.current?.setSatellite(satellite);
  }, [ready, satellite]);

  const originLat = route?.origin.lat;
  const originLng = route?.origin.lng;
  const destinationLat = route?.destination.lat;
  const destinationLng = route?.destination.lng;
  const routeLine = route?.encodedPolyline ?? null;
  const originLabel = labels.routeOrigin;
  const destinationLabel = labels.routeDestination;
  useEffect(() => {
    if (!ready) return;
    if (
      originLat === undefined ||
      originLng === undefined ||
      destinationLat === undefined ||
      destinationLng === undefined
    ) {
      controller.current?.setRoute(null);
      return;
    }
    controller.current?.setRoute({
      origin: { lat: originLat, lng: originLng },
      destination: { lat: destinationLat, lng: destinationLng },
      encodedPolyline: routeLine,
      labels: { origin: originLabel, destination: destinationLabel },
    });
  }, [ready, originLat, originLng, destinationLat, destinationLng, routeLine, originLabel, destinationLabel]);

  if (!browserKey || failed) return null;

  return (
    <View style={[styles.container, { height }]}>
      <View ref={host} style={StyleSheet.absoluteFill} />

      {/* The pin: fixed in the middle, its tip on the map's centre. It
          lets every touch through to the map underneath. */}
      {ready && !showsRoute ? (
        <View style={styles.pinLayer} pointerEvents="none" accessibilityRole="image" accessibilityLabel={labels.pin}>
          <View style={styles.pinHead}>
            <View style={styles.pinEye} />
          </View>
          <View style={styles.pinStem} />
        </View>
      ) : null}

      {ready ? (
        <Pressable
          style={styles.toggle}
          onPress={() => setSatellite((value) => !value)}
          accessibilityRole="button"
          accessibilityLabel={satellite ? labels.map : labels.satellite}
        >
          <Text style={styles.toggleText}>{satellite ? labels.map : labels.satellite}</Text>
        </Pressable>
      ) : null}

      {ready && !showsRoute ? (
        <Pressable
          style={styles.mine}
          onPress={() => callbacks.current.onMyLocationPress?.()}
          accessibilityRole="button"
          accessibilityLabel={labels.myLocation}
        >
          <View style={styles.mineDot} />
          <Text style={styles.toggleText}>{labels.myLocation}</Text>
        </Pressable>
      ) : null}

      {/* With the route shown, the way back to the pin. */}
      {ready && showsRoute && labels.adjustPickup ? (
        <Pressable
          style={styles.mine}
          onPress={() => callbacks.current.onAdjustPickupPress?.()}
          accessibilityRole="button"
          accessibilityLabel={labels.adjustPickup}
        >
          <View style={styles.pinDot} />
          <Text style={styles.toggleText}>{labels.adjustPickup}</Text>
        </Pressable>
      ) : null}

      {ready ? (
        <View style={styles.zoom}>
          <Pressable
            style={styles.zoomButton}
            onPress={() => controller.current?.zoomBy(1)}
            accessibilityRole="button"
            accessibilityLabel={labels.zoomIn}
          >
            <Text style={styles.zoomText}>+</Text>
          </Pressable>
          <Pressable
            style={styles.zoomButton}
            onPress={() => controller.current?.zoomBy(-1)}
            accessibilityRole="button"
            accessibilityLabel={labels.zoomOut}
          >
            <Text style={styles.zoomText}>−</Text>
          </Pressable>
        </View>
      ) : null}
    </View>
  );
}

const PIN_HEAD = 30;
const PIN_STEM = 16;

const styles = StyleSheet.create({
  container: {
    width: "100%",
    backgroundColor: "#101216",
    borderRadius: tokens.radius.lg,
    overflow: "hidden",
    position: "relative",
  },
  // The layer is as tall as the pin and sits so that the stem's lower
  // end is exactly on the middle of the map.
  pinLayer: {
    position: "absolute",
    left: "50%",
    top: "50%",
    width: PIN_HEAD,
    height: PIN_HEAD + PIN_STEM,
    marginLeft: -PIN_HEAD / 2,
    marginTop: -(PIN_HEAD + PIN_STEM),
    alignItems: "center",
  },
  pinHead: {
    width: PIN_HEAD,
    height: PIN_HEAD,
    borderRadius: PIN_HEAD / 2,
    backgroundColor: tokens.color.base.gold,
    borderWidth: 2,
    borderColor: "#0B0C0E",
    alignItems: "center",
    justifyContent: "center",
  },
  pinEye: {
    width: 10,
    height: 10,
    borderRadius: 5,
    backgroundColor: "#0B0C0E",
  },
  pinStem: {
    width: 3,
    height: PIN_STEM,
    backgroundColor: tokens.color.base.gold,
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
  mine: {
    position: "absolute",
    left: 10,
    bottom: 26,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: tokens.radius.pill,
    backgroundColor: "rgba(11,12,14,0.86)",
    borderWidth: tokens.border.width,
    borderColor: tokens.color.base.line,
  },
  mineDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
    backgroundColor: "#4C8DFF",
    borderWidth: 2,
    borderColor: "#FFFFFF",
  },
  // The pin in small, on the button that brings it back.
  pinDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
    backgroundColor: tokens.color.base.gold,
    borderWidth: 2,
    borderColor: "#0B0C0E",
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

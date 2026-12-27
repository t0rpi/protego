import { useEffect, useState } from "react";
import { StyleSheet, useWindowDimensions, View } from "react-native";
import {
  readMapFrameOrder,
  writeMapFrameEvent,
  type MapFrameEvent,
  type MapFrameOrder,
  type MapMarker,
} from "@protego/domain";
import { Map, PickupMap, tokens, type MapProps, type PickupMapProps } from "@protego/ui";

/**
 * The page the installed app shows where it needs the real map
 * (`/map-frame`, see packages/ui MapFrameView and @protego/domain
 * tracking/map-frame.ts).
 *
 * It is a page of the web app with nothing of the app on it: no
 * sign-in, no banner, no reading from the server. It waits for the
 * installed app to say what to draw (the kind of map and its inputs),
 * draws it with the same components the browser build uses, edge to
 * edge, and says back what the person did with the map. Opened in an
 * ordinary browser it stays an empty dark page: nobody is there to
 * tell it what to draw.
 */

type Bridge = { postMessage: (text: string) => void };

function tell(event: MapFrameEvent): void {
  const bridge = (window as unknown as { ReactNativeWebView?: Bridge }).ReactNativeWebView;
  bridge?.postMessage(writeMapFrameEvent(event));
}

/** Whether this address is the map page. Asked by the root layout, in a browser only. */
export function isMapFramePath(): boolean {
  return (
    typeof window !== "undefined" && window.location.pathname.replace(/\/+$/, "") === "/map-frame"
  );
}

export function MapFrame() {
  const [order, setOrder] = useState<MapFrameOrder | null>(null);
  const { height } = useWindowDimensions();

  useEffect(() => {
    const host = window as unknown as { __protegoMapFrame?: (text: string) => void };
    host.__protegoMapFrame = (text) => {
      const next = readMapFrameOrder(text);
      if (next) setOrder(next);
    };
    tell({ type: "ready" });
    return () => {
      delete host.__protegoMapFrame;
    };
  }, []);

  if (!order) return <View style={styles.page} />;

  if (order.kind === "map") {
    const props = order.props as unknown as MapProps;
    return (
      <View style={styles.page}>
        <Map
          {...props}
          markers={Array.isArray(props.markers) ? props.markers : []}
          height={height}
          onMarkerPress={(marker: MapMarker) => tell({ type: "markerPress", id: marker.id })}
        />
      </View>
    );
  }

  const props = order.props as unknown as PickupMapProps;
  return (
    <View style={styles.page}>
      <PickupMap
        {...props}
        height={height}
        onAvailabilityChange={(value) => tell({ type: "available", value })}
        onMoveStart={() => tell({ type: "moveStart" })}
        onCenterChange={(center) =>
          tell({ type: "centerChange", lat: center.lat, lng: center.lng })
        }
        onMyLocationPress={() => tell({ type: "myLocationPress" })}
        onAdjustPickupPress={() => tell({ type: "adjustPickupPress" })}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: tokens.color.semantic.surfaceApp },
});

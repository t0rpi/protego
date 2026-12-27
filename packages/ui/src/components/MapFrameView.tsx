import { useEffect, useRef, useState, type ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { WebView } from "react-native-webview";
import {
  isMapFrameAddress,
  readMapFrameEvent,
  writeMapFrameOrder,
  type MapFrameEvent,
  type MapFrameKind,
} from "@protego/domain";
import { tokens } from "../tokens";

/** How long the frame may take to say it is ready before the app stops waiting for it. */
const READY_PATIENCE_MS = 12000;

interface MapFrameViewProps {
  /** The address of the web app's `/map-frame` page. */
  frameUrl: string;
  kind: MapFrameKind;
  /** The map's inputs, as the map component of the web app takes them. Functions are left out on the way. */
  props: Record<string, unknown>;
  height: number;
  /** What the person did with the map. */
  onEvent?: (event: MapFrameEvent) => void;
  /** The frame could not be shown (no network, the page did not answer). Told once. */
  onFailed?: () => void;
  /** What is drawn instead when the frame cannot be shown. */
  fallback?: ReactNode;
}

/**
 * The real map, in the installed app.
 *
 * The app has no map of its own on a phone. It shows the web app's map
 * page in a frame and talks to it in the few words written down in
 * @protego/domain (tracking/map-frame.ts): the app says what to draw,
 * the page says what the person did. The page signs nobody in and
 * reads nothing from the server; it draws what it is told.
 *
 * The frame is kept on that one page: a link on the map (Google's
 * terms, its logo) does not turn it into a browser. When the page does
 * not come up in time, or fails, the fallback is drawn and the screen
 * goes on without the real map.
 */
export function MapFrameView({
  frameUrl,
  kind,
  props,
  height,
  onEvent,
  onFailed,
  fallback,
}: MapFrameViewProps) {
  const frame = useRef<WebView>(null);
  const [state, setState] = useState<"loading" | "ready" | "failed">("loading");
  const order = writeMapFrameOrder(kind, props);

  const callbacks = useRef({ onEvent, onFailed });
  useEffect(() => {
    callbacks.current = { onEvent, onFailed };
  });

  // The page takes its orders through one function it puts on itself;
  // the order travels as text inside text, so nothing in it can be read
  // as code.
  useEffect(() => {
    if (state !== "ready") return;
    frame.current?.injectJavaScript(
      `window.__protegoMapFrame && window.__protegoMapFrame(${JSON.stringify(order)}); true;`
    );
  }, [state, order]);

  useEffect(() => {
    if (state !== "loading") return;
    const patience = setTimeout(() => setState("failed"), READY_PATIENCE_MS);
    return () => clearTimeout(patience);
  }, [state]);

  useEffect(() => {
    if (state === "failed") callbacks.current.onFailed?.();
  }, [state]);

  if (state === "failed") return <>{fallback ?? null}</>;

  return (
    <View style={[styles.box, { height }]}>
      <WebView
        ref={frame}
        source={{ uri: frameUrl }}
        style={styles.frame}
        originWhitelist={["https://*"]}
        javaScriptEnabled
        domStorageEnabled
        setSupportMultipleWindows={false}
        nestedScrollEnabled
        overScrollMode="never"
        onShouldStartLoadWithRequest={(request) => isMapFrameAddress(frameUrl, request.url)}
        onError={() => setState("failed")}
        onHttpError={() => setState("failed")}
        onMessage={(message) => {
          const event = readMapFrameEvent(message.nativeEvent.data);
          if (!event) return;
          if (event.type === "ready") {
            setState("ready");
            return;
          }
          callbacks.current.onEvent?.(event);
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  box: {
    borderRadius: 16,
    overflow: "hidden",
    backgroundColor: tokens.color.semantic.surfaceCard,
  },
  frame: { flex: 1, backgroundColor: "transparent" },
});

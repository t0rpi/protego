/**
 * The Map slot (design/HANDOFF.md §6), in the installed app. In a
 * browser Metro picks Map.web.tsx instead, which draws Google's map
 * itself. On a phone the same map is shown inside a frame
 * (MapFrameView) when the app was built with the address of the map
 * page; without it, or when the page cannot be reached, this is the
 * schematic map, as before. The screens use `Map` and never know which
 * one they got.
 */
import { getMapFrameUrl } from "../maps/config";
import { MapFrameView } from "./MapFrameView";
import { MapSchematic, type MapProps } from "./MapSchematic";

export type { MapProps } from "./MapSchematic";
export type { MapMarker, MapMarkerKind } from "@protego/domain";

export function Map(props: MapProps) {
  const frameUrl = getMapFrameUrl();
  if (!frameUrl) return <MapSchematic {...props} />;
  const { onMarkerPress, height = 200, ...drawn } = props;
  return (
    <MapFrameView
      frameUrl={frameUrl}
      kind="map"
      props={drawn}
      height={height}
      fallback={<MapSchematic {...props} />}
      onEvent={(event) => {
        if (event.type !== "markerPress") return;
        const marker = props.markers.find((candidate) => candidate.id === event.id);
        if (marker) onMarkerPress?.(marker);
      }}
    />
  );
}

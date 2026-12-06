/**
 * The Map slot (design/HANDOFF.md §6). On a phone this is the schematic
 * map; in a browser Metro picks Map.web.tsx instead, which shows the
 * real map when there is a key for it. The screens use `Map` and never
 * know which one they got.
 */
export { MapSchematic as Map } from "./MapSchematic";
export type { MapProps } from "./MapSchematic";
export type { MapMarker, MapMarkerKind } from "@protego/domain";

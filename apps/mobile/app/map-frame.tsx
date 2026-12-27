import { Platform } from "react-native";
import { Redirect } from "expo-router";
import { MapFrame } from "../lib/map-frame";

/**
 * `/map-frame`: the page the installed app shows in a frame to get the
 * real map (lib/map-frame.tsx). The address has to exist for a browser
 * to open it; what is drawn there is decided by the root layout, which
 * shows the map page with nothing of the app around it. In the
 * installed app itself there is no such screen: it leads home.
 */
export default function MapFrameRoute() {
  return Platform.OS === "web" ? <MapFrame /> : <Redirect href="/" />;
}

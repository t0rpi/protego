/**
 * Checks the two apps made from this code (app.config.ts): what each
 * build would be called, which package it is, and which permissions it
 * asks Android for. It reads app.json and runs the same function Expo
 * runs, with the three things a build can say it is.
 *
 *   node --experimental-strip-types scripts/check-app-variants.mts
 */
import type { ExpoConfig } from "expo/config";
import appJson from "../app.json" with { type: "json" };
import { appVariant, configFor } from "../app.config.ts";

const base = appJson.expo as ExpoConfig & {
  android: {
    package: string;
    adaptiveIcon: { monochromeImage: string };
    blockedPermissions: string[];
  };
  extra: { eas: { projectId: string } };
};

function settingsOf(config: { plugins?: unknown[] }, name: string): Record<string, unknown> {
  const found = (config.plugins ?? []).find(
    (plugin) => Array.isArray(plugin) && plugin[0] === name
  );
  return Array.isArray(found) ? ((found[1] ?? {}) as Record<string, unknown>) : {};
}

const FIREBASE = "/build/secrets/google-services.json";

const client = configFor(base, appVariant("client"));
const agent = configFor(base, appVariant("agent"));
const both = configFor(base, appVariant(undefined));

const checks: [string, boolean][] = [
  ["a build that says nothing is app.json as it is", both === base],
  ["so is one that says something else", configFor(base, appVariant("dispatcher")) === base],
  ["the clients' app keeps the name PROTEGO", client.name === "PROTEGO"],
  ["and the package ro.protego.app", client.android?.package === "ro.protego.app"],
  ["and the link scheme protego", client.scheme === "protego"],
  [
    "it does not ask for the location service that runs with the app closed",
    settingsOf(client, "expo-location").isAndroidForegroundServiceEnabled === false,
  ],
  [
    "it still asks for the camera, with the reason written out",
    typeof settingsOf(client, "expo-image-picker").cameraPermission === "string",
  ],
  ["the agents' app is called PROTEGO Agent", agent.name === "PROTEGO Agent"],
  ["its package is ro.protego.agent", agent.android?.package === "ro.protego.agent"],
  ["its link scheme is its own", agent.scheme === "protego-agent"],
  ["its icon is its own", agent.icon === "./assets/store/agent-icon.png"],
  [
    "so is the icon Android cuts to shape, on gold",
    agent.android?.adaptiveIcon?.foregroundImage ===
      "./assets/store/agent-adaptive-foreground.png" &&
      agent.android?.adaptiveIcon?.backgroundColor === "#C9A227",
  ],
  [
    "it keeps the one-colour icon and the blocked permission from app.json",
    agent.android?.adaptiveIcon?.monochromeImage === base.android.adaptiveIcon.monochromeImage &&
      JSON.stringify(agent.android?.blockedPermissions) ===
        JSON.stringify(base.android.blockedPermissions),
  ],
  [
    "it asks for the location service that follows a mission",
    settingsOf(agent, "expo-location").isAndroidForegroundServiceEnabled === true,
  ],
  [
    "it does not ask for the camera",
    settingsOf(agent, "expo-image-picker").cameraPermission === false,
  ],
  [
    "both apps are the same Expo project",
    client.extra?.eas?.projectId === base.extra.eas.projectId &&
      agent.extra?.eas?.projectId === base.extra.eas.projectId,
  ],
  [
    "the location words name no agent in the clients' app and no pickup in the agents'",
    !/agent/i.test(String(settingsOf(client, "expo-location").locationWhenInUsePermission)) &&
      !/preluare|Shield/i.test(
        String(settingsOf(agent, "expo-location").locationWhenInUsePermission)
      ),
  ],
  [
    "without the Firebase file no build names one",
    client.android?.googleServicesFile === undefined &&
      agent.android?.googleServicesFile === undefined,
  ],
  [
    "with it, each app's build points at the file the build service gave",
    configFor(base, "client", FIREBASE).android?.googleServicesFile === FIREBASE &&
      configFor(base, "agent", FIREBASE).android?.googleServicesFile === FIREBASE &&
      configFor(base, "both", FIREBASE).android?.googleServicesFile === FIREBASE,
  ],
  [
    "and keeps everything else of that app",
    configFor(base, "agent", FIREBASE).android?.package === "ro.protego.agent" &&
      configFor(base, "agent", FIREBASE).name === "PROTEGO Agent" &&
      configFor(base, "client", FIREBASE).android?.package === "ro.protego.app",
  ],
  [
    "a blank path is no file",
    configFor(base, "client", "  ").android?.googleServicesFile === undefined,
  ],
  [
    "app.json itself is not changed by any of this",
    base.name === "PROTEGO" &&
      base.android.package === "ro.protego.app" &&
      !("googleServicesFile" in base.android),
  ],
];

let failed = 0;
for (const [name, ok] of checks) {
  if (!ok) failed += 1;
  console.log(`${ok ? "ok  " : "FAIL"} ${name}`);
}
console.log(`${checks.length - failed}/${checks.length} passed`);
if (failed > 0) process.exit(1);

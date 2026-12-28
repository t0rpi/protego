import type { ConfigContext, ExpoConfig } from "expo/config";

/**
 * Two apps from one code (decision of 2026-12-28): "PROTEGO" for
 * clients and "PROTEGO Agent" for agents, like the two web addresses.
 * app.json holds what they share; this file changes what differs, by
 * what the build says it is (EXPO_PUBLIC_APP_AUDIENCE, set per build
 * profile in eas.json and read at run time by lib/entrance.tsx).
 *
 *  - "client": the app in the store for everyone. It never follows a
 *    position with the app closed, so it does not ask Android for the
 *    location service that does.
 *  - "agent": its own name, package, link scheme and icon (the same
 *    mark, dark on gold), so both can sit on one phone. It follows the
 *    agent's position during a mission and never opens the camera.
 *  - anything else: app.json as it is, one app for both, as on a
 *    developer's machine.
 *
 * Notifications on Android need the Firebase project's
 * google-services.json in the build. The file is not in the
 * repository: it is given to Expo's build service as a file setting,
 * GOOGLE_SERVICES_JSON, and the build service hands this file its
 * path. One file holds both apps. A build made without it works, but
 * its phone never gets a notification (scripts/check-build-env.mts
 * says so, and refuses a build that ships without it).
 *
 * scripts/check-app-variants.mts checks the three of them.
 */
export type AppVariant = "client" | "agent" | "both";

export function appVariant(setting: string | undefined): AppVariant {
  const said = (setting ?? "").trim().toLowerCase();
  return said === "client" || said === "agent" ? said : "both";
}

type Plugin = NonNullable<ExpoConfig["plugins"]>[number];

/** The same plugin with some of its settings changed; other plugins are left alone. */
function withPluginSettings(
  plugins: Plugin[],
  name: string,
  change: Record<string, unknown>
): Plugin[] {
  return plugins.map((plugin) => {
    if (!Array.isArray(plugin) || plugin[0] !== name) return plugin;
    const settings = (plugin[1] ?? {}) as Record<string, unknown>;
    return [name, { ...settings, ...change }] as Plugin;
  });
}

/** The build with the Firebase file in it, when the build service gave one. */
function withFirebaseFile(config: ExpoConfig, firebaseFile: string | undefined): ExpoConfig {
  const path = (firebaseFile ?? "").trim();
  if (!path) return config;
  return { ...config, android: { ...config.android, googleServicesFile: path } };
}

export function configFor(
  base: ExpoConfig,
  variant: AppVariant,
  firebaseFile?: string
): ExpoConfig {
  return withFirebaseFile(variantOf(base, variant), firebaseFile);
}

function variantOf(base: ExpoConfig, variant: AppVariant): ExpoConfig {
  const plugins = base.plugins ?? [];

  if (variant === "client") {
    return {
      ...base,
      plugins: withPluginSettings(plugins, "expo-location", {
        locationWhenInUsePermission:
          "PROTEGO folosește locația ta pentru adresa de preluare și pentru Shield.",
        isAndroidForegroundServiceEnabled: false,
      }),
    };
  }

  if (variant === "agent") {
    return {
      ...base,
      name: "PROTEGO Agent",
      scheme: "protego-agent",
      icon: "./assets/store/agent-icon.png",
      android: {
        ...base.android,
        package: "ro.protego.agent",
        adaptiveIcon: {
          ...base.android?.adaptiveIcon,
          foregroundImage: "./assets/store/agent-adaptive-foreground.png",
          backgroundColor: "#C9A227",
        },
      },
      plugins: withPluginSettings(
        withPluginSettings(plugins, "expo-location", {
          locationWhenInUsePermission:
            "PROTEGO Agent folosește locația ta pentru poziția ta în timpul unei misiuni.",
          isAndroidForegroundServiceEnabled: true,
        }),
        "expo-image-picker",
        { cameraPermission: false }
      ),
    };
  }

  return base;
}

export default ({ config }: ConfigContext): ExpoConfig =>
  configFor(
    config as ExpoConfig,
    appVariant(process.env.EXPO_PUBLIC_APP_AUDIENCE),
    process.env.GOOGLE_SERVICES_JSON
  );

import "../lib/i18n";
// Defines the task that follows a mission from the agent's pocket; the
// phone wants it defined when the app's code is first loaded.
import "../lib/mission-tracking";
import { type ReactNode } from "react";
import { ActivityIndicator, Platform, StatusBar, StyleSheet, Text, View } from "react-native";
import { Stack } from "expo-router";
import { useFonts } from "expo-font";
import { useTranslation } from "react-i18next";
import { SafeAreaInsetsContext, useSafeAreaInsets } from "react-native-safe-area-context";
import { tokens, ui } from "@protego/ui";
import { SERVER_CONFIGURED } from "../lib/supabase";
import { AuthProvider, useAuth } from "../lib/auth-context";
import { StripeKeyBootWarning } from "../lib/stripe-key-guard";
import { useNotificationOpen } from "../lib/push";
import { NoticeHost } from "../lib/notice";
import { appFonts } from "../lib/fonts";
import { TestBuildBanner } from "../lib/test-build-banner";
import { NewVersionBanner } from "../lib/new-version-banner";
import { useEntrance, WrongEntrance } from "../lib/entrance";
import { AgentApplicationView } from "../lib/agent-application";
import { installWebHead } from "../lib/web-head";
import { installMaps } from "../lib/maps";
import { isMapFramePath, MapFrame } from "../lib/map-frame";

// Web only: the home-screen icon and name (lib/web-head.ts).
installWebHead();
installMaps();

/**
 * Root layout. M1 adds i18n init + auth session context, both consumed by
 * the (auth) screens. Font loading (Cinzel/Manrope) and the component
 * library land later, alongside packages/ui's real components (see
 * design/HANDOFF.md §3) — not needed yet for functional auth screens.
 *
 * Deliberately NOT wrapped in <StripeProvider> here (M7 change — it was
 * here from M5 through M6): @stripe/stripe-react-native is a native
 * module (see app.json's plugins), which plain Expo Go cannot load at
 * all. Mounting StripeProvider unconditionally at the root meant the
 * entire app failed to boot in Expo Go. It's now mounted locally, only
 * where actually needed (lib/payment-step.tsx, lib/overage-button.tsx),
 * so every other screen stays Expo-Go-testable; only those two specific
 * payment actions require an EAS dev-client build.
 */
export default function RootLayout() {
  // Manrope + Cinzel (design/HANDOFF.md §2). Rendering waits for them so
  // no screen flashes in the system font first; if loading ever fails
  // the app still opens, in the fallback font.
  const [fontsLoaded, fontError] = useFonts(appFonts);

  // The map page the installed app shows in a frame (lib/map-frame.tsx):
  // a browser address with nothing of the app around it.
  if (Platform.OS === "web" && isMapFramePath()) {
    return <MapFrame />;
  }

  // A build made without the server's address (lib/supabase.ts).
  if (!SERVER_CONFIGURED) {
    return (
      <View style={styles.page}>
        <DeviceFrame>{fontsLoaded || fontError ? <NotConfigured /> : <BootSpinner />}</DeviceFrame>
      </View>
    );
  }

  return (
    <AuthProvider>
      <View style={styles.page}>
        <DeviceFrame>
          {/* Only in the build of the public test link (lib/test-build.ts). */}
          {fontsLoaded || fontError ? <TestBuildBanner /> : null}
          {/* Web only: a tab left open says when a newer version exists. */}
          {fontsLoaded || fontError ? <NewVersionBanner /> : null}
          {fontsLoaded || fontError ? <RootNavigator /> : <BootSpinner />}
          {/* Founder QA (2026-08-07): a missing Stripe key must fail loudly
              at boot, on every screen — not silently until someone happens
              to reach a payment step. __DEV__-only, see stripe-key-guard.tsx. */}
          <StripeKeyBootWarning />
          <NoticeHost />
        </DeviceFrame>
      </View>
    </AuthProvider>
  );
}

const NO_INSETS = { top: 0, right: 0, bottom: 0, left: 0 };

/**
 * The frame every screen is drawn in.
 *
 * The installed app is drawn under the phone's status bar and under its
 * gesture bar (Android does that by itself now). Most screens were
 * written in a browser and start at the very top, where the clock is.
 * So the room for the two bars is kept here, once, for every screen,
 * and the screens that already kept it for themselves are told there is
 * nothing left to keep, so none keeps it twice. In a browser nothing
 * changes: the frame is the plain one it always was.
 */
function DeviceFrame({ children }: { children: ReactNode }) {
  if (Platform.OS === "web") return <View style={styles.frame}>{children}</View>;
  return <PhoneFrame>{children}</PhoneFrame>;
}

function PhoneFrame({ children }: { children: ReactNode }) {
  const insets = useSafeAreaInsets();
  return (
    <View
      style={[
        styles.frame,
        { paddingTop: insets.top, paddingBottom: insets.bottom, paddingLeft: insets.left, paddingRight: insets.right },
      ]}
    >
      {/* The app is dark: the clock and the battery are drawn light. */}
      <StatusBar barStyle="light-content" />
      <SafeAreaInsetsContext.Provider value={NO_INSETS}>{children}</SafeAreaInsetsContext.Provider>
    </View>
  );
}

/** The one screen of a build that has no server to talk to. */
function NotConfigured() {
  const { t } = useTranslation();
  return (
    <View style={styles.notConfigured} accessibilityRole="alert">
      <Text style={styles.notConfiguredTitle}>{t("common.notConfiguredTitle")}</Text>
      <Text style={styles.notConfiguredBody}>{t("common.notConfiguredBody")}</Text>
    </View>
  );
}

function BootSpinner() {
  return (
    <View style={styles.boot}>
      <ActivityIndicator color={tokens.color.base.gold} />
    </View>
  );
}

// On a phone the frame IS the screen. In a browser the app is still a
// phone app: the design draws it as a 430px column on a near-black page
// (ui_kits/client: `.phone` on `--void`), instead of stretching every
// screen across a desktop window.
const styles = StyleSheet.create({
  page: {
    flex: 1,
    backgroundColor: tokens.color.base.void,
    alignItems: Platform.OS === "web" ? "center" : "stretch",
  },
  frame: {
    flex: 1,
    width: "100%",
    maxWidth: Platform.OS === "web" ? 430 : undefined,
    backgroundColor: tokens.color.semantic.surfaceApp,
    overflow: "hidden",
  },
  shown: {
    flex: 1,
  },
  hidden: {
    display: "none",
  },
  boot: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: tokens.color.semantic.surfaceApp,
  },
  notConfigured: {
    flex: 1,
    justifyContent: "center",
    padding: tokens.spacing[6],
    gap: tokens.spacing[3],
    backgroundColor: tokens.color.semantic.surfaceApp,
  },
  notConfiguredTitle: {
    ...ui(700),
    fontSize: 20,
    color: tokens.color.semantic.textPrimary,
  },
  notConfiguredBody: {
    ...ui(500),
    fontSize: 15,
    lineHeight: 22,
    color: tokens.color.semantic.textSecondary,
  },
});

/**
 * Auth gate (2026-08-05 fix — logout crash, "child already has a parent").
 * Previously each authenticated screen (e.g. the Home tab) did its own
 * `if (!session) return <Redirect href="/login" />` check. That's exactly
 * the pattern Expo Router's own docs warn about: Tab navigators keep
 * every tab screen mounted in the background (not just the focused one),
 * so when `session` flips to null on sign-out, Home's background-mounted
 * Redirect fires a router.replace() at the same moment React Navigation
 * is already mid-transition from the sign-out button press — two
 * competing native view-tree mutations in the same tick, which is what
 * produced the native "child already has a parent" crash.
 *
 * `Stack.Protected` is Expo Router's own answer to this: only one guarded
 * group is ever mounted at a time, and it owns the mount/unmount itself
 * instead of leaving it to redirects scattered across leaf screens. This
 * is the ONLY place session gating happens now — do not add another
 * `<Redirect>` for "not logged in" anywhere else in the tree.
 */
function RootNavigator() {
  const { session, loading } = useAuth();
  const entrance = useEntrance(session?.user.id ?? null);
  // A tap on a notification opens its screen (lib/push.ts): once the
  // app has finished starting, for the signed-in person, at their door.
  useNotificationOpen({
    starting: loading || entrance.checking,
    signedIn: Boolean(session),
    doorOpen: !entrance.blocked,
  });

  if (loading) {
    return <BootSpinner />;
  }

  // The two doors (lib/entrance.tsx): at `agent.<domain>` only agent
  // accounts get the app, at `app.<domain>` agent accounts are sent to
  // their own door. The navigator stays mounted underneath and is only
  // hidden: taking it out of the tree while a sign-in or a sign-out is
  // navigating is exactly the race the comment above warns about.
  const hidden = entrance.checking || entrance.blocked;
  return (
    <>
      <View style={hidden ? styles.hidden : styles.shown}>
        <Stack screenOptions={{ headerShown: false, title: "PROTEGO" }}>
          <Stack.Protected guard={Boolean(session)}>
            <Stack.Screen name="(client)" />
            <Stack.Screen name="agent" />
          </Stack.Protected>
          <Stack.Protected guard={!session}>
            <Stack.Screen name="(auth)" />
          </Stack.Protected>
        </Stack>
      </View>
      {entrance.checking ? <BootSpinner /> : null}
      {/* The only ordinary account ever stopped is one at the agents'
          door. It is not sent away: this is where a person asks to work
          as an agent and waits for the company's answer. */}
      {!entrance.blocked ? null : entrance.accountKind === "client" ? (
        <AgentApplicationView atDoor onApproved={entrance.recheck} />
      ) : (
        <WrongEntrance accountKind={entrance.accountKind} />
      )}
    </>
  );
}

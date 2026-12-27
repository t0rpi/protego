import * as Notifications from "expo-notifications";
import Constants from "expo-constants";
import { Platform } from "react-native";
import { router } from "expo-router";
import i18n from "./i18n";
import { supabase } from "./supabase";

/**
 * The one Android channel PROTEGO's notifications arrive on. The same
 * name is in app.json (the notifications plugin's `defaultChannel`).
 */
export const PUSH_CHANNEL_ID = "protego";

/**
 * Android only. From Android 13 the phone does not even ask "allow
 * notifications?" until the app has a channel, and no push token is
 * given without one (Expo's notifications guide). So the channel is
 * made first, every time: making it again changes nothing but its name
 * and description. Its importance is the highest: a mission offer has a
 * time limit and must come up over whatever is on the screen, with
 * sound. Android lets the person lower that in the phone's settings.
 */
async function ensureAndroidChannel(): Promise<void> {
  if (Platform.OS !== "android") return;
  await Notifications.setNotificationChannelAsync(PUSH_CHANNEL_ID, {
    name: i18n.t("push.channelName"),
    description: i18n.t("push.channelDescription"),
    importance: Notifications.AndroidImportance.MAX,
    sound: "default",
    vibrationPattern: [0, 250, 250, 250],
    lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
  });
}

// Founder QA (2026-08-04): this runs unconditionally at module scope
// (imported from auth-context.tsx, mounted at the root layout), so a
// broken/missing native notifications module on a given build must
// never crash the whole app before anything renders -- same defense
// pattern as lib/stripe-key-guard.tsx. Root cause of one real crash:
// expo-notifications was never registered in app.json's plugins array,
// so the installed dev-client build's native side wasn't configured
// for it (fixed there too, but this guard stays regardless).
try {
  Notifications.setNotificationHandler({
    handleNotification: async () => ({
      shouldShowAlert: true,
      shouldPlaySound: true,
      shouldSetBadge: false,
      shouldShowBanner: true,
      shouldShowList: true,
    }),
  });
} catch {
  // No notification handler this session is not a reason to crash the app.
}

/**
 * Real Expo push registration (not a stub — the SMS fallback is the
 * stub, per this milestone's scope). Requests permission, gets an Expo
 * push token, and upserts it into push_tokens so notify_event()
 * (supabase/migrations/20260731120005_notifications.sql) has somewhere
 * to send to.
 *
 * A real Expo push token normally needs an EAS project ID
 * (app.json/eas.json), which this project hasn't configured yet — that
 * is a build/deployment concern, not something this milestone's app
 * code can fix. getExpoPushTokenAsync() is wrapped so a missing project
 * ID (or denied permission, or running in an environment without push
 * capability) fails quietly rather than crashing the screen that calls this.
 */
export async function registerForPushNotifications(userId: string): Promise<void> {
  // Expo push tokens are for the installed iOS/Android app. In a browser
  // there is nothing to register, and asking would only raise the
  // browser's own notification-permission prompt right after sign-in.
  if (Platform.OS === "web") return;

  try {
    await ensureAndroidChannel();
    const { status: existingStatus } = await Notifications.getPermissionsAsync();
    let finalStatus = existingStatus;
    if (existingStatus !== "granted") {
      const { status } = await Notifications.requestPermissionsAsync();
      finalStatus = status;
    }
    if (finalStatus !== "granted") return;

    const projectId = Constants.expoConfig?.extra?.eas?.projectId as string | undefined;
    const token = await Notifications.getExpoPushTokenAsync(projectId ? { projectId } : undefined);

    await supabase
      .from("push_tokens")
      .upsert({ user_id: userId, expo_push_token: token.data }, { onConflict: "user_id,expo_push_token" });
  } catch {
    // Best-effort — see the function comment. No push token this
    // session is not a reason to break the screen that requested one.
  }
}

/**
 * P2c QA fix: tapping the "new mission offer" push did nothing beyond
 * opening the app to wherever it last was — no deep link to the actual
 * offer, which was half of the founder's "vague notification" QA
 * finding (the other half was notify_event()'s message text itself,
 * fixed server-side in 20260808110001_notify_event_readable_copy.sql).
 * notify_on_mission_offer_created() already puts `offer_id` in the
 * push's data payload; this just needed a tap handler to act on it.
 * Registered once at the root layout (module lifetime, like the
 * notification handler above) — safe to call before a session exists,
 * since a tap can only happen for a notification this device actually
 * received while signed in.
 */
export function setupNotificationNavigation(): () => void {
  // No push notifications are delivered to the web build (see above),
  // so there is no tap to listen for.
  if (Platform.OS === "web") return () => {};

  const subscription = Notifications.addNotificationResponseReceivedListener((response) => {
    const data = response.notification.request.content.data as { offer_id?: string } | undefined;
    if (data?.offer_id) {
      router.push(`/agent/offer/${data.offer_id}`);
    }
  });
  return () => subscription.remove();
}

import { useCallback, useEffect, useRef } from "react";
import * as Notifications from "expo-notifications";
import Constants from "expo-constants";
import { Platform } from "react-native";
import { router, type Href } from "expo-router";
import { notificationOpenMoment, notificationTarget } from "@protego/domain";
import i18n from "./i18n";
import { supabase } from "./supabase";
import { currentAudience } from "./entrance";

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
 * A tap on a notification opens its screen.
 *
 * What the tap opens is decided in @protego/domain
 * (notifications/open-target.ts) from the three things a push carries:
 * the event, the mission, the offer. Two things used to go wrong here:
 *
 *  - only an offer's push opened anything; "the agent has arrived" or
 *    "mission completed" opened the app wherever it had been left;
 *  - a tap on a notification while the app was closed opened nothing:
 *    the tap happens before anything is listening, and navigating
 *    before the app's screens exist does not work.
 *
 * So the tap that started the app is asked for once the hook mounts,
 * every tap is remembered until the app can act on it, and acted on
 * only when someone is signed in and at the right door. A tap never
 * carries over into another person's session: if nobody is signed in
 * when the app has finished starting, it is dropped.
 *
 * Nothing in a push is trusted beyond "which screen": the screen reads
 * the mission or the offer from the server as the signed-in person.
 */
const handledTaps = new Set<string>();

export function useNotificationOpen(app: { starting: boolean; signedIn: boolean; doorOpen: boolean }): void {
  const moment = notificationOpenMoment(app);
  const momentRef = useRef(moment);
  const waiting = useRef<string | null>(null);

  const act = useCallback(() => {
    if (!waiting.current || momentRef.current === "wait") return;
    const target = waiting.current;
    waiting.current = null;
    if (momentRef.current === "go") router.push(target as Href);
  }, []);

  useEffect(() => {
    momentRef.current = moment;
    act();
  }, [moment, act]);

  useEffect(() => {
    // No push notifications are delivered to the web build (see above),
    // so there is no tap to listen for.
    if (Platform.OS === "web") return;
    let alive = true;
    const take = (response: Notifications.NotificationResponse | null) => {
      if (!alive || !response) return;
      const tapId = response.notification.request.identifier;
      if (handledTaps.has(tapId)) return;
      handledTaps.add(tapId);
      const target = notificationTarget(response.notification.request.content.data, currentAudience());
      if (!target) return;
      waiting.current = target;
      act();
    };
    // A missing or broken native notifications module must not take the
    // app down (same defence as the handler above).
    try {
      // The tap that started the app.
      Notifications.getLastNotificationResponseAsync().then(take, () => {});
      const subscription = Notifications.addNotificationResponseReceivedListener(take);
      return () => {
        alive = false;
        subscription.remove();
      };
    } catch {
      return () => {
        alive = false;
      };
    }
  }, [act]);
}

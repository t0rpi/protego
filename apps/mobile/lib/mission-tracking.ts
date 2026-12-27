import { Platform } from "react-native";
import {
  isTimeToSendPosition,
  isTrackingOverRefusal,
  newestPosition,
  type ReportedPosition,
} from "@protego/domain";
import { supabase } from "./supabase";

/**
 * The agent's position while the phone is in a pocket.
 *
 * With the mission screen open, the screen itself reads the position
 * and sends it. The moment the phone is locked or another app is in
 * front, the screen stops running, and the client and the dispatcher
 * would watch a mark that no longer moves. So on Android the mission is
 * also followed by what the phone calls a foreground service: a task
 * the phone keeps running, with a notification that stays up for as
 * long as it runs, so the agent always sees that the position is being
 * sent.
 *
 * What it does and does not do:
 *  - it runs only between "on the way" and the end of the mission, and
 *    only for the agent whose position is the one shown (the screen
 *    decides that and starts it);
 *  - it is started with the app in front, which is why it needs only
 *    the "while using the app" location permission, not "all the time"
 *    (read in the installed expo-location, LocationModule.kt: "a
 *    user-initiated foreground service with notification does NOT
 *    require the background location permission");
 *  - it stops when the screen says the mission is over, when the server
 *    says so (the mission ended while the phone was in the pocket), and
 *    when the app is closed;
 *  - it sends through record_mission_location(), the same door the
 *    screen uses, at the same rhythm.
 *
 * Android only for now. In a browser and on an iPhone nothing here
 * runs, and the screen goes on as before.
 */

export const MISSION_POSITION_TASK = "protego-mission-position";

export type PocketTrackingStart = "started" | "no_permission" | "unavailable";

let followedMissionId: string | null = null;
let lastSentAt: number | null = null;

type LocationModule = typeof import("expo-location");
type TaskManagerModule = typeof import("expo-task-manager");

/**
 * Loaded on demand and never in a browser, the way lib/gps-location.ts
 * loads expo-location: a build whose native side lacks one of the two
 * must not stop the app at start.
 */
function nativeModules(): { Location: LocationModule; TaskManager: TaskManagerModule } | null {
  if (Platform.OS !== "android") return null;
  try {
    return {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      Location: require("expo-location") as LocationModule,
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      TaskManager: require("expo-task-manager") as TaskManagerModule,
    };
  } catch {
    return null;
  }
}

/** What the task does with each batch of positions the phone hands it. */
async function onPositions(batch: readonly ReportedPosition[]): Promise<void> {
  const missionId = followedMissionId;
  if (!missionId) {
    // The phone kept the task but the app no longer knows which mission
    // it was for (it was restarted): nothing may be sent under a guess.
    await stopMissionTracking();
    return;
  }
  const position = newestPosition(batch);
  const now = Date.now();
  if (!position || !isTimeToSendPosition(lastSentAt, now)) return;
  lastSentAt = now;
  const { error } = await supabase.rpc("record_mission_location", {
    p_mission_id: missionId,
    p_lat: position.lat,
    p_lng: position.lng,
  });
  if (error && isTrackingOverRefusal(error.message)) await stopMissionTracking();
}

// The phone asks that a task be defined when the app's code is first
// loaded, not later from a screen: the root layout imports this file.
const loaded = nativeModules();
if (loaded) {
  try {
    loaded.TaskManager.defineTask(MISSION_POSITION_TASK, async ({ data, error }) => {
      if (error) return;
      try {
        await onPositions((data as { locations?: ReportedPosition[] } | null)?.locations ?? []);
      } catch {
        // A point that could not be sent is not a reason to end the task: the next one is tried.
      }
    });
  } catch {
    // No task this session: the mission screen goes on sending while it is open.
  }
}

/**
 * Starts following a mission from the pocket. Call it with the app in
 * front (the phone refuses otherwise) and with the location already
 * allowed: it never asks for permission itself, the screen does.
 * `notice` is what the phone shows for as long as the position is sent.
 */
export async function startMissionTracking(
  missionId: string,
  notice: { title: string; body: string }
): Promise<PocketTrackingStart> {
  const native = nativeModules();
  if (!native) return "unavailable";
  const { Location, TaskManager } = native;
  try {
    if (!TaskManager.isTaskDefined(MISSION_POSITION_TASK)) return "unavailable";
    const permission = await Location.getForegroundPermissionsAsync();
    if (!permission.granted) return "no_permission";

    if (followedMissionId !== missionId) lastSentAt = null;
    followedMissionId = missionId;
    if (await Location.hasStartedLocationUpdatesAsync(MISSION_POSITION_TASK)) return "started";

    await Location.startLocationUpdatesAsync(MISSION_POSITION_TASK, {
      accuracy: Location.Accuracy.High,
      // The phone may report this often; what is sent is thinned to the
      // server's own rhythm (isTimeToSendPosition).
      timeInterval: 10000,
      distanceInterval: 0,
      foregroundService: {
        notificationTitle: notice.title,
        notificationBody: notice.body,
        notificationColor: "#C9A227",
        // Closing the app ends it: nothing goes on behind a closed app.
        killServiceOnDestroy: true,
      },
    });
    return "started";
  } catch {
    followedMissionId = null;
    return "unavailable";
  }
}

/** Stops it. Safe to call when nothing is running. */
export async function stopMissionTracking(): Promise<void> {
  followedMissionId = null;
  lastSentAt = null;
  const native = nativeModules();
  if (!native) return;
  try {
    if (await native.Location.hasStartedLocationUpdatesAsync(MISSION_POSITION_TASK)) {
      await native.Location.stopLocationUpdatesAsync(MISSION_POSITION_TASK);
    }
  } catch {
    // Nothing was running, or the phone has already ended it.
  }
}

/** The mission being followed from the pocket, if any. */
export function pocketTrackedMission(): string | null {
  return followedMissionId;
}

import { AppState, Platform } from "react-native";
import { createSupabaseClient } from "@protego/supabase";
import { deviceSessionStorage } from "./session-storage";

const supabaseUrl = process.env.EXPO_PUBLIC_SUPABASE_URL ?? "";
const supabaseAnonKey = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY ?? "";

/**
 * False in a build that was made without the server's address. The
 * client below cannot be created from nothing (it stops the whole app
 * at start, and on a phone that is a crash with no words), so such a
 * build gets a stand-in address and the root layout shows one plain
 * screen saying what is missing, instead of the app.
 */
export const SERVER_CONFIGURED = supabaseUrl.length > 0 && supabaseAnonKey.length > 0;

export const supabase = createSupabaseClient(
  SERVER_CONFIGURED ? supabaseUrl : "https://not-configured.invalid",
  SERVER_CONFIGURED ? supabaseAnonKey : "not-configured",
  {
    // The installed app: the session stays on the phone, so the person is
    // still signed in when they open the app again. A browser: unchanged.
    sessionStorage: deviceSessionStorage(),
  }
);

// The installed app renews its session only while it is in front; a
// browser does this by itself, from the page's own visibility.
if (Platform.OS !== "web") {
  AppState.addEventListener("change", (state) => {
    if (state === "active") {
      supabase.auth.startAutoRefresh();
    } else {
      supabase.auth.stopAutoRefresh();
    }
  });
}

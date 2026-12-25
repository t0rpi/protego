import { AppState, Platform } from "react-native";
import { createSupabaseClient } from "@protego/supabase";
import { deviceSessionStorage } from "./session-storage";

const supabaseUrl = process.env.EXPO_PUBLIC_SUPABASE_URL ?? "";
const supabaseAnonKey = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY ?? "";

export const supabase = createSupabaseClient(supabaseUrl, supabaseAnonKey, {
  // The installed app: the session stays on the phone, so the person is
  // still signed in when they open the app again. A browser: unchanged.
  sessionStorage: deviceSessionStorage(),
});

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

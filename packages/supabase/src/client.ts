import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { KeyValueStore } from "./chunked-storage";
import type { Database } from "./database.types";

export type ProtegoSupabaseClient = SupabaseClient<Database>;

/**
 * Thin factory around supabase-js so apps/web and apps/mobile share one
 * typed client, each supplying its own platform env values (Next.js
 * `NEXT_PUBLIC_*` vs Expo `EXPO_PUBLIC_*` — see .env.example).
 *
 * Never pass a service-role key here — this client is for browser/app
 * contexts only (CLAUDE.md: "no service-role key client-side"). Server-only
 * code (route handlers, Edge Functions) should create its own admin client
 * directly with @supabase/supabase-js where the service-role key is read
 * from a server-only env var.
 */
export interface ProtegoClientOptions {
  /**
   * Where the signed-in session is kept between two openings of the
   * app. A browser keeps it by itself; the installed app has to be
   * given a place (see chunked-storage.ts), or the person is signed out
   * every time the app is closed.
   */
  sessionStorage?: KeyValueStore;
}

export function createSupabaseClient(
  supabaseUrl: string,
  supabaseAnonKey: string,
  options: ProtegoClientOptions = {}
): ProtegoSupabaseClient {
  if (!supabaseUrl || !supabaseAnonKey) {
    throw new Error(
      "createSupabaseClient: supabaseUrl and supabaseAnonKey are required (check your app's .env.local)."
    );
  }

  if (!options.sessionStorage) {
    return createClient<Database>(supabaseUrl, supabaseAnonKey);
  }

  return createClient<Database>(supabaseUrl, supabaseAnonKey, {
    auth: {
      storage: options.sessionStorage,
      persistSession: true,
      autoRefreshToken: true,
      // An installed app has no address bar to read a session from.
      detectSessionInUrl: false,
    },
  });
}

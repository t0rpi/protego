import { Platform } from "react-native";
import * as SecureStore from "expo-secure-store";
import { createChunkedStorage, type KeyValueStore } from "@protego/supabase";

/**
 * Where the installed app keeps the signed-in session between two
 * openings: the phone's protected storage (Android Keystore, iOS
 * Keychain), in pieces, because one entry there takes about 2 KB and a
 * session is longer (see @protego/supabase chunked-storage).
 *
 * Without it the person was signed out every time the app was closed
 * (found reading the code, 2026-12-22): supabase-js keeps a session in
 * the browser's storage by itself, and an installed app has none.
 *
 * In a browser this returns nothing and the client keeps its own way.
 */
export function deviceSessionStorage(): KeyValueStore | undefined {
  if (Platform.OS === "web") return undefined;

  // Readable after the phone was unlocked once since it started: the
  // agent's app has to renew its session with the screen locked, in a
  // pocket, during a mission.
  const options: SecureStore.SecureStoreOptions = {
    keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK,
  };

  return createChunkedStorage({
    getItem: (key) => SecureStore.getItemAsync(key, options),
    setItem: (key, value) => SecureStore.setItemAsync(key, value, options),
    removeItem: (key) => SecureStore.deleteItemAsync(key, options),
  });
}

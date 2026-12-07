import { useEffect, useRef, useState } from "react";
import { Platform, Pressable, StyleSheet, Text } from "react-native";
import { usePathname } from "expo-router";
import { useTranslation } from "react-i18next";
import { tokens, ui } from "@protego/ui";

/**
 * In a browser the app stays loaded for as long as the tab is open, so
 * a tab opened yesterday keeps running yesterday's version and nothing
 * says so (founder test, 2026-12-07: the phone showed the old booking
 * screen until the page was pulled down to reload).
 *
 * This strip appears when the server has a newer version than the one
 * running, and reloads on tap. It never reloads by itself: a booking
 * half filled in must not vanish under the client's fingers.
 *
 * Web only. The installed app is updated by the store.
 */

/** How often a tab left open asks, at most. */
const CHECK_EVERY_MS = 5 * 60 * 1000;
/** Moving between screens asks too, but not more often than this. */
const CHECK_ON_NAVIGATION_MS = 60 * 1000;

const ENTRY_SCRIPT = /entry-[0-9a-f]+\.js/;

/** The app's script as this page loaded it ("entry-<hash>.js"); null on a dev server. */
function loadedEntry(): string | null {
  if (typeof document === "undefined") return null;
  for (const script of Array.from(document.scripts)) {
    const match = ENTRY_SCRIPT.exec(script.src);
    if (match) return match[0];
  }
  return null;
}

export function NewVersionBanner() {
  const { t } = useTranslation();
  const pathname = usePathname();
  const [stale, setStale] = useState(false);
  const checkRef = useRef<((minGapMs: number) => void) | null>(null);

  useEffect(() => {
    if (Platform.OS !== "web") return;
    const running = loadedEntry();
    if (!running) return;

    let stopped = false;
    // The page has just loaded: it is the newest there is.
    let lastCheck = Date.now();

    const check = (minGapMs: number) => {
      if (stopped || document.visibilityState !== "visible") return;
      const now = Date.now();
      if (now - lastCheck < minGapMs) return;
      lastCheck = now;
      fetch("/", { cache: "no-store" })
        .then((response) => (response.ok ? response.text() : ""))
        .then((html) => {
          const served = ENTRY_SCRIPT.exec(html);
          if (!stopped && served && served[0] !== running) setStale(true);
        })
        .catch(() => {
          // Offline or the server busy: the next check asks again.
        });
    };

    const onReturn = () => check(CHECK_ON_NAVIGATION_MS);
    document.addEventListener("visibilitychange", onReturn);
    window.addEventListener("focus", onReturn);
    const timer = setInterval(() => check(CHECK_EVERY_MS), CHECK_EVERY_MS);
    checkRef.current = check;

    return () => {
      stopped = true;
      checkRef.current = null;
      document.removeEventListener("visibilitychange", onReturn);
      window.removeEventListener("focus", onReturn);
      clearInterval(timer);
    };
  }, []);

  useEffect(() => {
    checkRef.current?.(CHECK_ON_NAVIGATION_MS);
  }, [pathname]);

  if (!stale) return null;
  return (
    <Pressable
      style={styles.strip}
      accessibilityRole="button"
      onPress={() => {
        if (typeof window !== "undefined") window.location.reload();
      }}
    >
      <Text style={styles.text}>{t("common.newVersion")}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  strip: {
    backgroundColor: tokens.color.semantic.surfaceCard,
    borderBottomWidth: 1,
    borderBottomColor: tokens.color.base.gold,
    paddingVertical: tokens.spacing[2],
    paddingHorizontal: tokens.spacing[3],
    alignItems: "center",
  },
  text: {
    ...ui(600),
    color: tokens.color.base.gold,
    fontSize: 13,
    textAlign: "center",
    textDecorationLine: "underline",
  },
});

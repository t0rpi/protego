import { useEffect, useSyncExternalStore } from "react";
import { Alert, Platform, Pressable, StyleSheet, Text } from "react-native";
import { tokens } from "@protego/ui";

interface Notice {
  id: number;
  title: string;
  message?: string;
}

let current: Notice | null = null;
let nextId = 1;
const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function getSnapshot() {
  return current;
}

function dismiss() {
  current = null;
  emit();
}

/**
 * Same call shape as Alert.alert(title, message). On a phone it IS
 * Alert.alert. On the web build Alert.alert does nothing at all
 * (react-native-web ships it as an empty stub), so every message a
 * screen raised this way — a failed SOS, "link sent" — simply never
 * appeared. There it shows as a banner rendered by <NoticeHost />
 * instead; not window.alert(), which freezes the page until dismissed.
 */
export function showNotice(title: string, message?: string): void {
  if (Platform.OS !== "web") {
    Alert.alert(title, message);
    return;
  }
  current = { id: nextId++, title, message };
  emit();
}

/** Mounted once, in the root layout. Renders nothing on native. */
export function NoticeHost() {
  const notice = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(dismiss, 8000);
    return () => clearTimeout(timer);
  }, [notice]);

  if (Platform.OS !== "web" || !notice) return null;

  return (
    <Pressable style={styles.banner} onPress={dismiss} accessibilityRole="alert">
      <Text style={styles.title}>{notice.title}</Text>
      {notice.message ? <Text style={styles.message}>{notice.message}</Text> : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  banner: {
    position: "absolute",
    top: tokens.spacing[4],
    left: tokens.spacing[4],
    right: tokens.spacing[4],
    zIndex: 1000,
    backgroundColor: tokens.color.semantic.surfaceCard,
    borderWidth: tokens.border.width,
    borderColor: tokens.color.semantic.borderGold,
    borderRadius: tokens.radius.md,
    padding: tokens.spacing[4],
    gap: tokens.spacing[1],
  },
  title: {
    color: tokens.color.semantic.textPrimary,
    fontSize: tokens.typography.size.body,
    fontWeight: "700",
  },
  message: {
    color: tokens.color.semantic.textSecondary,
    fontSize: tokens.typography.size.small,
  },
});

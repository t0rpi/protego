import type { ColorValue } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { tokens, ui } from "@protego/ui";

type IoniconName = keyof typeof Ionicons.glyphMap;

/**
 * A tab icon as the design draws it: a line icon in BOTH states — only
 * the colour changes (gold when active). No filled variant.
 */
export function tabIcon(name: IoniconName) {
  function TabIcon({ color }: { color: ColorValue }) {
    return <Ionicons name={name} size={22} color={color as string} />;
  }
  return TabIcon;
}

// Design `.pg-tab`: 12px above the icon, a 22px icon, the label, 10px
// below — about 60px in all. The navigator's own tab item already pads
// 5px top and bottom and boxes the icon at 28px, so 5 + 28 + 2 + 14 + 5
// fits with room to spare; adding item padding on top of that is what
// squeezes the label out again.
const BAR_HEIGHT = 60;

/**
 * The tab bar both apps share (design `.pg-tabbar` / `.pg-tab`).
 *
 * The height is set explicitly, with the label always under the icon.
 * Left to its defaults the navigator picks a 49px bar and, on a wide
 * window, a different label layout — and at 49px the Manrope label does
 * not fit under the icon: it was squeezed to a few pixels and its lower
 * half cut off (seen live, 2026-12-03).
 */
export function useTabBarOptions() {
  const insets = useSafeAreaInsets();
  return {
    headerShown: false,
    tabBarActiveTintColor: tokens.color.base.goldHi,
    tabBarInactiveTintColor: tokens.color.semantic.textTertiary,
    tabBarLabelPosition: "below-icon",
    tabBarStyle: {
      height: BAR_HEIGHT + insets.bottom,
      backgroundColor: tokens.color.semantic.surfaceCard,
      borderTopColor: tokens.color.semantic.border,
    },
    tabBarLabelStyle: {
      ...ui(600),
      fontSize: tokens.typography.size.micro,
      lineHeight: 14,
      marginTop: 2,
    },
  } as const;
}

import { Tabs } from "expo-router";
import { useTranslation } from "react-i18next";
import { tabIcon, useTabBarOptions } from "../../../lib/tab-bar";

/**
 * Client tab bar (design/HANDOFF.md §3 TabBar, §8.2: 4 tabs incl. Shield
 * as a permanent tab — a PRD §3 requirement missing from the original
 * prototype). P2a QA fix (2026-08-07): no tabBarIcon meant the vendored
 * bottom-tabs renderIcon() returned null and reserved zero space for an
 * icon — founder/coordinator described the resulting gap as an "empty
 * box" on every tab. Wired real Ionicons (already bundled with Expo,
 * no native rebuild) instead of waiting for the planned Lucide pass.
 * Booking/mission/verify-identity stay outside this group as Stack-
 * pushed screens (unchanged), reachable from the Home tab.
 */
export default function ClientTabsLayout() {
  const { t } = useTranslation();
  const tabBarOptions = useTabBarOptions();

  return (
    <Tabs screenOptions={tabBarOptions}>
      <Tabs.Screen
        name="index"
        options={{ title: t("tabs.home"), tabBarIcon: tabIcon("home-outline") }}
      />
      <Tabs.Screen
        name="shield"
        options={{ title: t("tabs.shield"), tabBarIcon: tabIcon("shield-outline") }}
      />
      <Tabs.Screen
        name="history"
        options={{ title: t("tabs.history"), tabBarIcon: tabIcon("list-outline") }}
      />
      <Tabs.Screen
        name="profile"
        options={{ title: t("tabs.profile"), tabBarIcon: tabIcon("person-outline") }}
      />
    </Tabs>
  );
}

import { Tabs } from "expo-router";
import { useTranslation } from "react-i18next";
import { tabIcon, useTabBarOptions } from "../../../lib/tab-bar";

/**
 * Agent tab bar (2026-08-04 tab bar nav pass) — Home (availability/offer/
 * mission entry points, unchanged content, just relocated), Earnings
 * (unchanged content, relocated), Profile (new, minimal). Screen-content
 * restyle onto the packages/ui component library is Pass D, not this
 * pass — see that work's own commit notes.
 *
 * P2a QA fix (2026-08-07): no tabBarIcon meant the vendored bottom-tabs
 * renderIcon() returned null for every tab — founder/coordinator saw
 * this as an "empty box" on both apps. Wired real Ionicons here too.
 */
export default function AgentTabsLayout() {
  const { t } = useTranslation();
  const tabBarOptions = useTabBarOptions();

  return (
    <Tabs screenOptions={tabBarOptions}>
      <Tabs.Screen
        name="index"
        options={{ title: t("tabs.home"), tabBarIcon: tabIcon("home-outline") }}
      />
      <Tabs.Screen
        name="earnings"
        options={{
          title: t("agentApp.earningsTitle"),
          tabBarIcon: tabIcon("cash-outline"),
        }}
      />
      <Tabs.Screen
        name="profile"
        options={{ title: t("tabs.profile"), tabBarIcon: tabIcon("person-outline") }}
      />
    </Tabs>
  );
}

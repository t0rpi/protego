import { useCallback, useState } from "react";
import { useFocusEffect } from "expo-router";
import { AgentApplicationView } from "../../lib/agent-application";

/**
 * The request to work as an agent, as a screen opened from Profile.
 * Used where one app serves both clients and agents; in the agents'
 * own app the same view is the door itself (lib/agent-application.tsx,
 * app/_layout.tsx).
 */
export default function AgentApplicationScreen() {
  // Read again each time the screen comes back: the person may have just written their name in Profile.
  const [visits, setVisits] = useState(0);
  useFocusEffect(useCallback(() => setVisits((n) => n + 1), []));
  return <AgentApplicationView refreshKey={visits} />;
}

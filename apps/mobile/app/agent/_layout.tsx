import { useEffect, useState } from "react";
import { ActivityIndicator, View } from "react-native";
import { Redirect, Stack } from "expo-router";
import { tokens } from "@protego/ui";
import { supabase } from "../../lib/supabase";
import { useAuth } from "../../lib/auth-context";

/**
 * The agent area lives under a real "/agent" URL segment (2026-12-03).
 * It used to be an "(agent)" route group, which adds nothing to the
 * URL — so its /mission/[id] and /profile were the very same addresses
 * as the client's. Inside the app that resolved by context; on a direct
 * load (a browser reload on the web build, a deep link) a client got
 * the agent's mission screen or the agent's tab bar. Every agent URL is
 * now unambiguous: /agent, /agent/earnings, /agent/profile,
 * /agent/mission/[id], /agent/offer/[id].
 *
 * It also checks the role, so a client who opens an /agent address goes
 * back to their own home instead of an empty agent shell. This is a
 * courtesy, not the access control — RLS already refuses agent data to
 * anyone who is not that agent.
 *
 * The redirect only ever fires for a signed-in user whose role is KNOWN
 * to be something other than agent. With no session it renders the
 * stack as before and lets the root layout's Stack.Protected unmount
 * this group — see RootNavigator's comment on why a redirect must never
 * race the sign-out transition. If the role lookup fails (no network)
 * the agent keeps the app.
 */
export default function AgentLayout() {
  const { session } = useAuth();
  const userId = session?.user.id ?? null;
  const [checked, setChecked] = useState<{ userId: string; role: string | null } | null>(null);

  useEffect(() => {
    if (!userId) return;
    let cancelled = false;
    supabase
      .from("profiles")
      .select("role")
      .eq("id", userId)
      .single()
      .then(
        ({ data }) => {
          if (!cancelled) setChecked({ userId, role: data?.role ?? null });
        },
        () => {
          if (!cancelled) setChecked({ userId, role: null });
        }
      );
    return () => {
      cancelled = true;
    };
  }, [userId]);

  const role = checked && checked.userId === userId ? checked.role : undefined;

  if (userId && role === undefined) {
    return (
      <View
        style={{
          flex: 1,
          alignItems: "center",
          justifyContent: "center",
          backgroundColor: tokens.color.semantic.surfaceApp,
        }}
      >
        <ActivityIndicator color={tokens.color.base.gold} />
      </View>
    );
  }

  if (userId && role && role !== "agent") {
    return <Redirect href="/" />;
  }

  return <Stack screenOptions={{ headerShown: false }} />;
}

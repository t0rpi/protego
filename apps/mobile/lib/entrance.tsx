import { useCallback, useEffect, useState } from "react";
import { Linking, Platform, Pressable, ScrollView, StyleSheet, Text } from "react-native";
import { useTranslation } from "react-i18next";
import { audienceForBuild, audienceForHost, entranceHost, entranceVerdict, type Audience } from "@protego/domain";
import { tokens, ui } from "@protego/ui";
import { supabase } from "./supabase";
import { authStyles } from "./auth-styles";
import { BrandLockup } from "./brand-lockup";

/**
 * The two doors of the web app: `app.<domain>` for clients and
 * `agent.<domain>` for agents (founder decision, 2026-12-10; the rule
 * and its tests are in @protego/domain, entrance/audience.ts).
 *
 * Same build behind both web doors. The installed app is one of two
 * apps made from this code, "PROTEGO" for clients and "PROTEGO Agent"
 * for agents (decision of 2026-12-28), and each is one of the doors:
 * the build says which. Everywhere else - a build that says nothing, a
 * plain localhost, a preview address - there is one door for both.
 */

/** Who this door is for: the address says it in a browser, the build in an installed app. */
export function currentAudience(): Audience {
  if (Platform.OS !== "web") return audienceForBuild(process.env.EXPO_PUBLIC_APP_AUDIENCE);
  if (typeof window === "undefined") return "any";
  return audienceForHost(window.location.hostname);
}

/** The other door, as a host to show and an address to open. Null where there is none. */
export function otherEntrance(to: "client" | "agent"): { host: string; url: string } | null {
  if (Platform.OS !== "web" || typeof window === "undefined") return null;
  const host = entranceHost(window.location.host, to);
  return host ? { host, url: `${window.location.protocol}//${host}/` } : null;
}

export type EntranceState = (
  | { checking: boolean; blocked: false }
  | { checking: false; blocked: true; accountKind: "agent" | "client" | "staff" }
) & {
  /** Asks again whose account this is: an account can become an agent's while the door is shut. */
  recheck: () => void;
};

/** A role lookup that never answers must not keep the app behind a spinner. */
const ROLE_LOOKUP_PATIENCE_MS = 6000;

/**
 * Whether the signed-in account belongs at this door.
 *
 * One small question (the account's role) per sign-in, asked only at an
 * address that is one of the two doors. While it is being asked the
 * state is `checking`, so an agent at the clients' door does not see a
 * flash of the client app first. A lookup that fails or hangs lets the
 * person in: this is a courtesy, the database decides what they can do.
 */
export function useEntrance(userId: string | null): EntranceState {
  const [audience] = useState<Audience>(currentAudience);
  const [known, setKnown] = useState<{ userId: string; role: string | null } | null>(null);
  const [round, setRound] = useState(0);
  const recheck = useCallback(() => setRound((n) => n + 1), []);

  useEffect(() => {
    if (audience === "any" || !userId) return;
    let cancelled = false;
    const settle = (role: string | null) => {
      if (!cancelled) setKnown({ userId, role });
    };
    const patience = setTimeout(() => settle(null), ROLE_LOOKUP_PATIENCE_MS);
    supabase
      .from("profiles")
      .select("role")
      .eq("id", userId)
      .single()
      .then(
        ({ data }) => {
          clearTimeout(patience);
          settle(data?.role ?? null);
        },
        () => {
          clearTimeout(patience);
          settle(null);
        }
      );
    return () => {
      cancelled = true;
      clearTimeout(patience);
    };
  }, [audience, userId, round]);

  if (audience === "any" || !userId) return { checking: false, blocked: false, recheck };
  if (!known || known.userId !== userId) return { checking: true, blocked: false, recheck };
  const verdict = entranceVerdict(audience, known.role);
  return verdict.allowed
    ? { checking: false, blocked: false, recheck }
    : { checking: false, blocked: true, accountKind: verdict.accountKind, recheck };
}

/**
 * What an account sees at the wrong door: whose door this is, where its
 * own is, and a way out of the account. It replaces the app's screens;
 * it does not navigate anywhere by itself.
 *
 * An ordinary account at the agents' door does not get this screen: it
 * gets the request to work as an agent (lib/agent-application.tsx).
 */
export function WrongEntrance({ accountKind }: { accountKind: "agent" | "staff" }) {
  const { t } = useTranslation();
  const other = accountKind === "staff" ? null : otherEntrance(accountKind);

  const title = t(accountKind === "agent" ? "entrance.wrongAgentTitle" : "entrance.wrongClientTitle");
  // An installed app has no address to send the person to: it names the other app.
  const body = t(
    accountKind === "staff"
      ? "entrance.wrongStaffBody"
      : other
        ? "entrance.wrongAgentBody"
        : "entrance.wrongAgentBodyApp"
  );

  return (
    <ScrollView style={styles.screen} contentContainerStyle={authStyles.container}>
      <BrandLockup />
      <Text style={authStyles.title}>{title}</Text>
      <Text style={authStyles.intro}>{body}</Text>
      {other ? (
        <>
          {/* The address itself, selectable: a link may be blocked or lead nowhere. */}
          <Text style={styles.host} selectable>
            {other.host}
          </Text>
          <Pressable
            style={authStyles.button}
            accessibilityRole="link"
            onPress={() => {
              if (Platform.OS === "web" && typeof window !== "undefined") window.location.assign(other.url);
              else void Linking.openURL(other.url);
            }}
          >
            <Text style={authStyles.buttonText}>{t("entrance.open", { host: other.host })}</Text>
          </Pressable>
        </>
      ) : null}
      <Pressable
        style={styles.signOut}
        accessibilityRole="button"
        onPress={() => {
          void supabase.auth.signOut();
        }}
      >
        <Text style={authStyles.linkText}>{t("common.signOut")}</Text>
      </Pressable>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: tokens.color.semantic.surfaceApp,
  },
  host: {
    ...ui(600),
    color: tokens.color.base.gold,
    fontSize: tokens.typography.size.body,
    textAlign: "center",
  },
  signOut: {
    alignItems: "center",
    padding: tokens.spacing[3],
  },
});

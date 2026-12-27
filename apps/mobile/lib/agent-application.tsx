import { useCallback, useEffect, useState } from "react";
import {
  ActivityIndicator,
  Linking,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { Redirect, useRouter } from "expo-router";
import { useTranslation } from "react-i18next";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  agentApplicationProblemKey,
  agentApplicationState,
  hasFirstAndFamilyName,
  normalizePersonName,
  normalizeWorkPhone,
  PERSON_NAME_MAX,
  type AgentApplicationState,
} from "@protego/domain";
import { BackButton, Banner, Button, TopBar, tokens, ui } from "@protego/ui";
import { supabase } from "./supabase";
import { useAuth } from "./auth-context";
import { otherEntrance } from "./entrance";

const NOTE_MAX = 500;

interface Known {
  state: AgentApplicationState;
  name: string | null;
  declinedReason: string | null;
}

interface Props {
  /**
   * The view IS the door: what an ordinary account sees in the agents'
   * app (and at the agents' web address) until it is an agent's. No way
   * back, the name asked right here, a way to look again and a way out
   * of the account.
   */
  atDoor?: boolean;
  /** At the door: the account has become an agent's, the door may open. */
  onApproved?: () => void;
  /** Changes when the view should read the account again (the screen came back into view). */
  refreshKey?: number;
}

/**
 * "Vreau să lucrez ca agent": where a person asks, from the app, to
 * work as an agent (the founder's rule of 2026-12-27: the agent starts
 * the account, the company approves it).
 *
 * The request is a work phone and, if the person wants, a few words.
 * Nothing else is asked here: the professional certificate is checked
 * by the office from the original, and the contract is signed with the
 * licensed company, before an admin approves. Until then the account
 * stays an ordinary account. The view follows where the person stands:
 * nothing sent, waiting, declined (with the reason, and the form
 * again), approved (the agent's side of the app opens).
 *
 * It is shown in two places (decision of 2026-12-28, two apps from one
 * code). In the agents' app it is the door itself, see `atDoor`. Where
 * one app serves both, it is a screen opened from Profile
 * (app/(client)/agent-application.tsx).
 */
export function AgentApplicationView({ atDoor = false, onApproved, refreshKey = 0 }: Props) {
  const { t } = useTranslation();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { session } = useAuth();
  const userId = session?.user.id ?? null;

  const [known, setKnown] = useState<Known | null>(null);
  const [typedName, setTypedName] = useState("");
  const [phone, setPhone] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!userId) return;
    const [profile, row] = await Promise.all([
      supabase.from("profiles").select("role, full_name").eq("id", userId).single(),
      supabase
        .from("agents")
        .select("status, applied_at, declined_at, declined_reason")
        .eq("id", userId)
        .maybeSingle(),
    ]);
    if (profile.error || !profile.data || row.error) return;
    const state = agentApplicationState(profile.data.role, row.data);
    setKnown({
      state,
      name: profile.data.full_name?.trim() || null,
      declinedReason: row.data?.declined_reason ?? null,
    });
    if (state === "agent" && atDoor) {
      // The app underneath was started for an ordinary account: put it
      // on the agent's side before the door opens.
      router.replace("/agent");
      onApproved?.();
    }
  }, [userId, atDoor, onApproved, router]);

  // Read on arrival and each time the screen comes back: the person may
  // have just written their name in Profile, or the answer may have come.
  useEffect(() => {
    const first = setTimeout(() => void load(), 0);
    return () => clearTimeout(first);
  }, [load, refreshKey]);

  const leave = () => (router.canGoBack() ? router.back() : router.replace("/"));

  async function send() {
    if (busy || !known || !userId) return;
    setProblem(null);

    // At the door there is no Profile to write the name in: it is asked
    // here and saved first, with the rule an agent's name has anyway.
    let typed: string | null = null;
    if (!known.name) {
      typed = normalizePersonName(typedName);
      if (!typed || !hasFirstAndFamilyName(typed)) {
        setProblem(t("agentApply.problemNameDoor"));
        return;
      }
    }
    const number = normalizeWorkPhone(phone);
    if (!number) {
      setProblem(t("agentApply.problemPhone"));
      return;
    }

    setBusy(true);
    if (typed) {
      const { error: nameError } = await supabase
        .from("profiles")
        .update({ full_name: typed })
        .eq("id", userId);
      if (nameError) {
        setBusy(false);
        setProblem(t("agentApply.problemRetry"));
        return;
      }
    }
    const words = note.trim();
    const { error } = await supabase.rpc("apply_as_agent", {
      p_work_phone: number,
      ...(words ? { p_note: words } : {}),
    });
    if (error) {
      setBusy(false);
      setProblem(t(agentApplicationProblemKey(error.details)));
      void load();
      return;
    }
    await load();
    setBusy(false);
  }

  // Approved. Where one app serves both, the app's own start decides
  // what an agent sees; at the door, `load` has already opened it.
  if (known?.state === "agent" && !atDoor) return <Redirect href="/" />;

  const asks = known?.state === "none" || known?.state === "declined";
  // At the door, a client who came to the wrong place is told where theirs is.
  const clientDoor = atDoor ? otherEntrance("client") : null;

  return (
    <View style={styles.page}>
      <TopBar
        title={t("agentApply.title")}
        topInset={insets.top}
        leading={
          atDoor ? undefined : (
            <BackButton label={t("common.back")} onPress={leave}>
              <Ionicons name="chevron-back" size={18} color={tokens.color.semantic.textSecondary} />
            </BackButton>
          )
        }
      />
      <ScrollView
        contentContainerStyle={[styles.body, { paddingBottom: insets.bottom + tokens.spacing[6] }]}
        keyboardShouldPersistTaps="handled"
      >
        {known === null || (known.state === "agent" && atDoor) ? (
          <ActivityIndicator color={tokens.color.base.gold} style={styles.wait} />
        ) : null}

        {known?.state === "waiting" ? (
          <>
            <Banner tone="review" title={t("agentApply.waitingTitle")}>
              {t(atDoor ? "agentApply.waitingBodyDoor" : "agentApply.waitingBody")}
            </Banner>
            {atDoor ? (
              <Button
                label={t("agentApply.lookAgain")}
                variant="ghost"
                onPress={() => void load()}
              />
            ) : (
              <Button label={t("common.back")} variant="ghost" onPress={leave} />
            )}
          </>
        ) : null}

        {asks && known ? (
          <>
            {known.state === "declined" ? (
              <Banner tone="warn" title={t("agentApply.declinedTitle")}>
                {known.declinedReason
                  ? t("agentApply.declinedBodyReason", { reason: known.declinedReason })
                  : t("agentApply.declinedBody")}
              </Banner>
            ) : null}
            <Text style={styles.text}>
              {t(atDoor ? "agentApply.introDoor" : "agentApply.intro")}
            </Text>
            <Text style={styles.text}>{t("agentApply.needs")}</Text>

            {known.name ? (
              <Text style={styles.text}>{t("agentApply.nameOnAccount", { name: known.name })}</Text>
            ) : atDoor ? (
              <View style={styles.field}>
                <Text style={styles.label}>{t("agentApply.nameLabel")}</Text>
                <TextInput
                  value={typedName}
                  onChangeText={(value) => {
                    setTypedName(value);
                    setProblem(null);
                  }}
                  maxLength={PERSON_NAME_MAX}
                  autoComplete="name"
                  autoCapitalize="words"
                  accessibilityLabel={t("agentApply.nameLabel")}
                  style={styles.input}
                />
              </View>
            ) : (
              <>
                <Banner tone="info" title={t("agentApply.noNameTitle")}>
                  {t("agentApply.noNameBody")}
                </Banner>
                <Button
                  label={t("agentApply.noNameCta")}
                  variant="ghost"
                  onPress={() => router.push("/profile")}
                />
              </>
            )}

            <View style={styles.field}>
              <Text style={styles.label} nativeID="agent-apply-phone">
                {t("agentApply.phoneLabel")}
              </Text>
              <TextInput
                value={phone}
                onChangeText={(value) => {
                  setPhone(value);
                  setProblem(null);
                }}
                placeholder="07xx xxx xxx"
                placeholderTextColor={tokens.color.semantic.textTertiary}
                keyboardType="phone-pad"
                autoComplete="tel"
                accessibilityLabel={t("agentApply.phoneLabel")}
                style={styles.input}
              />
            </View>

            <View style={styles.field}>
              <Text style={styles.label}>{t("agentApply.noteLabel")}</Text>
              <TextInput
                value={note}
                onChangeText={setNote}
                maxLength={NOTE_MAX}
                multiline
                accessibilityLabel={t("agentApply.noteLabel")}
                style={[styles.input, styles.note]}
              />
            </View>

            {problem ? (
              <Text style={styles.problem} accessibilityRole="alert">
                {problem}
              </Text>
            ) : null}

            <Button
              label={t("agentApply.send")}
              loading={busy}
              disabled={!known.name && !atDoor}
              onPress={send}
            />
            <Text style={styles.small}>
              {t(atDoor ? "agentApply.afterSendDoor" : "agentApply.afterSend")}
            </Text>
          </>
        ) : null}

        {atDoor && known && known.state !== "agent" ? (
          <View style={styles.doorFoot}>
            <Text style={styles.small}>
              {t(clientDoor ? "agentApply.clientHintWeb" : "agentApply.clientHintApp")}
            </Text>
            {clientDoor ? (
              <>
                {/* The address itself, selectable: a link may be blocked or lead nowhere. */}
                <Text style={styles.host} selectable>
                  {clientDoor.host}
                </Text>
                <Button
                  label={t("entrance.open", { host: clientDoor.host })}
                  variant="ghost"
                  onPress={() => {
                    if (Platform.OS === "web" && typeof window !== "undefined")
                      window.location.assign(clientDoor.url);
                    else void Linking.openURL(clientDoor.url);
                  }}
                />
              </>
            ) : null}
            <Button
              label={t("common.signOut")}
              variant="ghost"
              onPress={() => void supabase.auth.signOut()}
            />
          </View>
        ) : null}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: tokens.color.semantic.surfaceApp },
  body: { padding: tokens.spacing.gutter, gap: tokens.spacing[4] },
  wait: { marginTop: tokens.spacing[8] },
  text: { ...ui(500), fontSize: 15, lineHeight: 22, color: tokens.color.semantic.textSecondary },
  small: { ...ui(500), fontSize: 13, lineHeight: 19, color: tokens.color.semantic.textSecondary },
  field: { gap: tokens.spacing[2] },
  label: { ...ui(700), fontSize: 14, color: tokens.color.semantic.textPrimary },
  input: {
    ...ui(500),
    fontSize: 16,
    color: tokens.color.semantic.textPrimary,
    backgroundColor: tokens.color.semantic.surfaceCard,
    borderWidth: 1,
    borderColor: tokens.color.semantic.border,
    borderRadius: 12,
    paddingHorizontal: tokens.spacing[3],
    paddingVertical: tokens.spacing[3],
  },
  note: { minHeight: 84, textAlignVertical: "top" },
  problem: { ...ui(600), fontSize: 14, lineHeight: 20, color: tokens.color.base.danger },
  doorFoot: {
    marginTop: tokens.spacing[4],
    paddingTop: tokens.spacing[4],
    borderTopWidth: 1,
    borderTopColor: tokens.color.semantic.border,
    gap: tokens.spacing[3],
  },
  host: { ...ui(600), fontSize: 15, color: tokens.color.base.gold, textAlign: "center" },
});

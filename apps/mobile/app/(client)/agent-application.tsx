import { useCallback, useState } from "react";
import { ActivityIndicator, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { Redirect, useFocusEffect, useRouter } from "expo-router";
import { useTranslation } from "react-i18next";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  agentApplicationProblemKey,
  agentApplicationState,
  normalizeWorkPhone,
  type AgentApplicationState,
} from "@protego/domain";
import { BackButton, Banner, Button, TopBar, tokens, ui } from "@protego/ui";
import { supabase } from "../../lib/supabase";
import { useAuth } from "../../lib/auth-context";

const NOTE_MAX = 500;

interface Known {
  state: AgentApplicationState;
  name: string | null;
  declinedReason: string | null;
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
 * stays an ordinary account. The screen follows where the person
 * stands: nothing sent, waiting, declined (with the reason, and the
 * form again), approved (the agent's side of the app opens).
 */
export default function AgentApplicationScreen() {
  const { t } = useTranslation();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { session } = useAuth();
  const userId = session?.user.id ?? null;

  const [known, setKnown] = useState<Known | null>(null);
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
    setKnown({
      state: agentApplicationState(profile.data.role, row.data),
      name: profile.data.full_name?.trim() || null,
      declinedReason: row.data?.declined_reason ?? null,
    });
  }, [userId]);

  // Read again each time the screen comes back: the person may have just written their name in Profile.
  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load])
  );

  const leave = () => (router.canGoBack() ? router.back() : router.replace("/"));

  async function send() {
    if (busy) return;
    const number = normalizeWorkPhone(phone);
    if (!number) {
      setProblem(t("agentApply.problemPhone"));
      return;
    }
    setProblem(null);
    setBusy(true);
    const words = note.trim();
    const { error } = await supabase.rpc("apply_as_agent", {
      p_work_phone: number,
      ...(words ? { p_note: words } : {}),
    });
    if (error) {
      setBusy(false);
      setProblem(t(agentApplicationProblemKey(error.details)));
      return;
    }
    await load();
    setBusy(false);
  }

  if (known?.state === "agent") return <Redirect href="/" />;

  const asks = known?.state === "none" || known?.state === "declined";

  return (
    <View style={styles.page}>
      <TopBar
        title={t("agentApply.title")}
        topInset={insets.top}
        leading={
          <BackButton label={t("common.back")} onPress={leave}>
            <Ionicons name="chevron-back" size={18} color={tokens.color.semantic.textSecondary} />
          </BackButton>
        }
      />
      <ScrollView
        contentContainerStyle={[styles.body, { paddingBottom: insets.bottom + tokens.spacing[6] }]}
        keyboardShouldPersistTaps="handled"
      >
        {known === null ? (
          <ActivityIndicator color={tokens.color.base.gold} style={styles.wait} />
        ) : null}

        {known?.state === "waiting" ? (
          <>
            <Banner tone="review" title={t("agentApply.waitingTitle")}>
              {t("agentApply.waitingBody")}
            </Banner>
            <Button label={t("common.back")} variant="ghost" onPress={leave} />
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
            <Text style={styles.text}>{t("agentApply.intro")}</Text>
            <Text style={styles.text}>{t("agentApply.needs")}</Text>

            {known.name ? (
              <Text style={styles.text}>{t("agentApply.nameOnAccount", { name: known.name })}</Text>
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
              disabled={!known.name}
              onPress={send}
            />
            <Text style={styles.small}>{t("agentApply.afterSend")}</Text>
          </>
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
});

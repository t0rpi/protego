import { useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useTranslation } from "react-i18next";
import { closeAccountProblem, closeAccountProblemKey } from "@protego/domain";
import { Button, Card, tokens, ui } from "@protego/ui";
import { supabase } from "./supabase";
import { showNotice } from "./notice";

/**
 * "Șterge contul", at the bottom of the client's Profile.
 *
 * A quiet link first; pressed, it opens what will happen, in the
 * person's words: what is erased, what the company keeps and why, and
 * that it cannot be undone. Only the button under that text closes the
 * account. The closing itself is done by the server
 * (supabase/functions/close-account): this asks for it, says plainly
 * why when the answer is "not yet", and signs the person out when it
 * is done.
 */
export function CloseAccount() {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  async function close() {
    if (busy) return;
    setProblem(null);
    setBusy(true);
    let answer: unknown = null;
    let failed = false;
    try {
      const { data, error } = await supabase.functions.invoke("close-account", { body: {} });
      if (error) {
        failed = true;
        // The server's reason travels in the body of its refusal.
        const response = (error as { context?: unknown }).context;
        if (response && typeof (response as Response).json === "function") {
          answer = await (response as Response).json().catch(() => null);
        }
      } else {
        answer = data;
      }
    } catch {
      failed = true;
    }
    if (failed || (answer as { closed?: unknown } | null)?.closed !== true) {
      setBusy(false);
      setProblem(t(closeAccountProblemKey(closeAccountProblem(answer))));
      return;
    }
    showNotice(t("profile.closeDone"));
    // Only this device has to forget the session: on the server the sign-in no longer exists.
    await supabase.auth.signOut({ scope: "local" }).catch(() => undefined);
  }

  if (!open) {
    return (
      <Pressable
        accessibilityRole="button"
        onPress={() => setOpen(true)}
        style={styles.link}
        hitSlop={8}
      >
        <Text style={styles.linkText}>{t("profile.closeLink")}</Text>
      </Pressable>
    );
  }

  return (
    <Card style={styles.card}>
      <Text style={styles.title} accessibilityRole="header">
        {t("profile.closeTitle")}
      </Text>
      <Text style={styles.text}>{t("profile.closeErased")}</Text>
      <Text style={styles.text}>{t("profile.closeKept")}</Text>
      <Text style={styles.text}>{t("profile.closeFinal")}</Text>
      {problem ? (
        <Text style={styles.problem} accessibilityRole="alert">
          {problem}
        </Text>
      ) : null}
      <View style={styles.actions}>
        <Button label={t("profile.closeConfirm")} variant="danger" loading={busy} onPress={close} />
        <Button
          label={t("profile.closeCancel")}
          variant="ghost"
          disabled={busy}
          onPress={() => {
            setOpen(false);
            setProblem(null);
          }}
        />
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  link: { alignSelf: "center", paddingVertical: tokens.spacing[3] },
  linkText: {
    ...ui(600),
    fontSize: 14,
    color: tokens.color.semantic.textSecondary,
    textDecorationLine: "underline",
  },
  card: { gap: tokens.spacing[3] },
  title: { ...ui(700), fontSize: 17, color: tokens.color.semantic.textPrimary },
  text: { ...ui(500), fontSize: 14, lineHeight: 21, color: tokens.color.semantic.textSecondary },
  problem: { ...ui(600), fontSize: 14, lineHeight: 20, color: tokens.color.base.danger },
  actions: { gap: tokens.spacing[2] },
});

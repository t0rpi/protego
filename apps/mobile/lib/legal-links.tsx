import { Linking, Platform, Pressable, StyleSheet, Text, View } from "react-native";
import { useTranslation } from "react-i18next";
import { canAskToAcceptDocuments, legalLinks } from "@protego/domain";
import { Card, tokens } from "@protego/ui";
import { authStyles } from "./auth-styles";

/**
 * The documents a person can open from the app: the terms, the privacy
 * policy, and how an account is deleted (the rule and its reasons are
 * in @protego/domain, legal/links.ts).
 *
 * The terms and the policy are written with the lawyer and live on the
 * public site. Their addresses reach a build as settings; a build that
 * ships is refused without them (scripts/check-build-env.mts). A build
 * that has none shows neither, and does not say that anything is
 * accepted.
 */
export const LEGAL_LINKS = legalLinks({
  terms: process.env.EXPO_PUBLIC_TERMS_URL,
  privacy: process.env.EXPO_PUBLIC_PRIVACY_URL,
  accountDeletion: process.env.EXPO_PUBLIC_ACCOUNT_DELETION_URL,
});

function open(url: string): void {
  // In a browser a document opens beside the app, not in place of it.
  if (Platform.OS === "web" && typeof window !== "undefined") {
    window.open(url, "_blank", "noopener,noreferrer");
    return;
  }
  void Linking.openURL(url).catch(() => undefined);
}

function DocumentLink({ label, url }: { label: string; url: string }) {
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={label}
      onPress={() => open(url)}
      style={styles.row}
    >
      <Text style={styles.rowText}>{label}</Text>
      <Text style={styles.rowMark} aria-hidden>
        ›
      </Text>
    </Pressable>
  );
}

/** "Documente", for a Profile screen: every document this build can open. */
export function LegalDocuments() {
  const { t } = useTranslation();
  return (
    <>
      <Text style={styles.sectionLabel}>{t("legal.docsTitle")}</Text>
      <Card style={styles.card}>
        {LEGAL_LINKS.terms ? (
          <DocumentLink label={t("legal.terms")} url={LEGAL_LINKS.terms} />
        ) : null}
        {LEGAL_LINKS.privacy ? (
          <DocumentLink label={t("legal.privacy")} url={LEGAL_LINKS.privacy} />
        ) : null}
        <DocumentLink label={t("legal.accountDeletion")} url={LEGAL_LINKS.accountDeletion} />
      </Card>
    </>
  );
}

/**
 * The small print under a sign-up form. With both documents at hand it
 * says what continuing means and lets the person read them first.
 * Without them it says only what happens next.
 */
export function SignUpLegalNote({ next }: { next: string }) {
  const { t } = useTranslation();
  if (!canAskToAcceptDocuments(LEGAL_LINKS) || !LEGAL_LINKS.terms || !LEGAL_LINKS.privacy) {
    return next ? <Text style={authStyles.note}>{next}</Text> : null;
  }
  return (
    <View style={styles.note}>
      <Text style={authStyles.note}>
        {next ? `${next} ` : ""}
        {t("legal.acceptBycontinuing")}
      </Text>
      <View style={styles.noteLinks}>
        <Pressable accessibilityRole="link" onPress={() => open(LEGAL_LINKS.terms as string)}>
          <Text style={styles.noteLink}>{t("legal.terms")}</Text>
        </Pressable>
        <Pressable accessibilityRole="link" onPress={() => open(LEGAL_LINKS.privacy as string)}>
          <Text style={styles.noteLink}>{t("legal.privacy")}</Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  sectionLabel: {
    color: tokens.color.semantic.textTertiary,
    fontSize: tokens.typography.size.caption,
    textTransform: "uppercase",
    letterSpacing: 1,
    marginTop: tokens.spacing[2],
  },
  card: { gap: 0 },
  row: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: tokens.spacing[3],
    paddingVertical: tokens.spacing[3],
    minHeight: 44,
  },
  rowText: {
    flex: 1,
    color: tokens.color.semantic.textPrimary,
    fontSize: tokens.typography.size.body,
  },
  rowMark: { color: tokens.color.base.gold, fontSize: 20 },
  note: { gap: tokens.spacing[2] },
  noteLinks: { flexDirection: "row", flexWrap: "wrap", gap: tokens.spacing[4] },
  noteLink: {
    color: tokens.color.base.gold,
    fontSize: tokens.typography.size.small,
    textDecorationLine: "underline",
    paddingVertical: tokens.spacing[1],
  },
});

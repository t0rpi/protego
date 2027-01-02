import { useState } from "react";
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from "react-native";
import { useRouter } from "expo-router";
import { useTranslation } from "react-i18next";
import {
  normalizeSignupEmail,
  testSignupProblemKey,
  TEST_SIGNUP_PASSWORD_MIN,
} from "@protego/domain";
import { supabase } from "../../lib/supabase";
import { authStyles } from "../../lib/auth-styles";
import { BrandLockup } from "../../lib/brand-lockup";
import { currentAudience } from "../../lib/entrance";
import { SignUpLegalNote } from "../../lib/legal-links";

/**
 * "Cont nou" with an e-mail and a password (lib/test-build.ts,
 * TEST_SIGNUP). It exists only in the builds that go on the team's
 * phones while there is no SMS provider, so that a person can make an
 * account from nothing, the way a real client or agent would; the real
 * way in is the phone number with a code (login/register/otp). It is
 * not on the public test link and never in a build that ships
 * (app/(auth)/_layout.tsx, scripts/check-build-env.mts).
 *
 * The account it makes is an ordinary account. In the agents' app the
 * person then sends the request to work as an agent and the company
 * approves it; nothing here makes anyone an agent.
 *
 * Whether the account works at once or after a link from an e-mail is
 * the server's setting, not this screen's: it shows what the server
 * answered.
 */
export default function DevSignupScreen() {
  const { t } = useTranslation();
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [sentTo, setSentTo] = useState<string | null>(null);

  const forAgents = currentAudience() === "agent";
  const toSignIn = () => (router.canGoBack() ? router.back() : router.replace("/dev-login"));

  async function make() {
    if (busy) return;
    const address = normalizeSignupEmail(email);
    if (!address) {
      setProblem(t("testSignup.problemEmail"));
      return;
    }
    if (password.length < TEST_SIGNUP_PASSWORD_MIN) {
      setProblem(t("testSignup.problemPassword"));
      return;
    }
    setProblem(null);
    setBusy(true);
    const { data, error } = await supabase.auth.signUp({ email: address, password });
    setBusy(false);
    if (error) {
      setProblem(t(testSignupProblemKey(error.code)));
      return;
    }
    // The server let the person in at once, or it sent a link to press first.
    if (data.session) {
      router.replace("/");
      return;
    }
    setPassword("");
    setSentTo(address);
  }

  return (
    <KeyboardAvoidingView
      style={{ flex: 1 }}
      behavior={Platform.OS === "ios" ? "padding" : "height"}
    >
      <ScrollView contentContainerStyle={authStyles.container} keyboardShouldPersistTaps="handled">
        <BrandLockup tag={forAgents ? t("entrance.agentTag") : undefined} />

        {sentTo ? (
          <>
            <Text style={authStyles.title}>{t("testSignup.sentTitle")}</Text>
            <Text style={authStyles.intro}>{t("testSignup.sentBody", { email: sentTo })}</Text>
            <Pressable style={authStyles.button} accessibilityRole="button" onPress={toSignIn}>
              <Text style={authStyles.buttonText}>{t("testSignup.toSignIn")}</Text>
            </Pressable>
          </>
        ) : (
          <>
            <Text style={authStyles.title}>{t("testSignup.title")}</Text>
            <Text style={authStyles.intro}>
              {t(forAgents ? "testSignup.introAgent" : "testSignup.intro")}
            </Text>

            <View>
              <Text style={authStyles.label}>{t("testLogin.email")}</Text>
              <TextInput
                style={authStyles.input}
                value={email}
                onChangeText={(value) => {
                  setEmail(value);
                  setProblem(null);
                }}
                placeholder="nume@exemplu.ro"
                placeholderTextColor="#6B7178"
                keyboardType="email-address"
                autoCapitalize="none"
                autoComplete="email"
                textContentType="emailAddress"
                accessibilityLabel={t("testLogin.email")}
              />
            </View>

            <View>
              <Text style={authStyles.label}>{t("testLogin.password")}</Text>
              <View style={{ flexDirection: "row", alignItems: "center" }}>
                <TextInput
                  style={[authStyles.input, { flex: 1 }]}
                  value={password}
                  onChangeText={(value) => {
                    setPassword(value);
                    setProblem(null);
                  }}
                  placeholder="••••••••"
                  placeholderTextColor="#6B7178"
                  secureTextEntry={!showPassword}
                  autoCapitalize="none"
                  autoComplete="new-password"
                  textContentType="newPassword"
                  accessibilityLabel={t("testLogin.password")}
                />
                <Pressable
                  onPress={() => setShowPassword((v) => !v)}
                  style={{ position: "absolute", right: 12, padding: 8 }}
                >
                  <Text style={authStyles.linkText}>
                    {showPassword ? t("testLogin.hide") : t("testLogin.show")}
                  </Text>
                </Pressable>
              </View>
              <Text style={authStyles.intro}>{t("testSignup.passwordHint")}</Text>
            </View>

            <SignUpLegalNote next="" />

            {problem ? (
              <Text style={authStyles.error} accessibilityRole="alert">
                {problem}
              </Text>
            ) : null}

            <Pressable
              style={[authStyles.button, busy && authStyles.buttonDisabled]}
              accessibilityRole="button"
              onPress={make}
              disabled={busy}
            >
              {busy ? (
                <ActivityIndicator color="#161307" />
              ) : (
                <Text style={authStyles.buttonText}>{t("testSignup.submit")}</Text>
              )}
            </Pressable>

            <Pressable
              accessibilityRole="link"
              onPress={toSignIn}
              style={{ alignItems: "center", padding: 12 }}
            >
              <Text style={authStyles.linkText}>{t("testSignup.haveAccount")}</Text>
            </Pressable>
          </>
        )}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

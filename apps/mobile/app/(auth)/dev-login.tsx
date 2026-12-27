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
import { supabase } from "../../lib/supabase";
import { authStyles } from "../../lib/auth-styles";
import { BrandLockup } from "../../lib/brand-lockup";
import { currentAudience } from "../../lib/entrance";
import { TEST_SIGNUP } from "../../lib/test-build";

/**
 * Dev/QA-only entry point: email+password sign-in for seeded test accounts
 * (docs/testing/demo-accounts.md), bypassing phone OTP. Needed because the
 * remote project has no SMS provider configured yet, so the real
 * register/login screens (phone OTP, per MASTERPROMPT §5A) can't be used
 * for hands-on device testing today. Not part of the product's real auth
 * flow — do not link from onboarding, remove or gate behind a build flag
 * before any real App Store submission.
 *
 * It is also the way in on the public test link (lib/test-build.ts),
 * where people outside the team see it, so its words are in the app's
 * language and say what the screen is for.
 */
export default function DevLoginScreen() {
  const { t } = useTranslation();
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function handleSignIn() {
    setError(null);
    setLoading(true);

    const { error: signInError } = await supabase.auth.signInWithPassword({ email, password });

    setLoading(false);

    if (signInError) {
      // The one refusal a tester meets: a mistyped address or password.
      setError(/invalid login credentials/i.test(signInError.message) ? t("testLogin.wrong") : signInError.message);
      return;
    }

    router.replace("/");
  }

  const canSubmit = email.trim().length > 0 && password.length > 0 && !loading;
  // At the agents' door (agent.<domain>, or the agents' app) the screen says so.
  const forAgents = currentAudience() === "agent";
  // Where a new account can be made (the phone builds, lib/test-build.ts) the words say that too.
  const introKey = TEST_SIGNUP
    ? forAgents
      ? "testLogin.introAgentPhone"
      : "testLogin.introPhone"
    : forAgents
      ? "testLogin.introAgent"
      : "testLogin.intro";

  return (
    <KeyboardAvoidingView
      style={{ flex: 1 }}
      behavior={Platform.OS === "ios" ? "padding" : "height"}
    >
      <ScrollView contentContainerStyle={authStyles.container} keyboardShouldPersistTaps="handled">
        <BrandLockup tag={forAgents ? t("entrance.agentTag") : undefined} />
        <Text style={authStyles.title}>{t(forAgents ? "testLogin.titleAgent" : "testLogin.title")}</Text>
        <Text style={authStyles.intro}>{t(introKey)}</Text>

        <View>
          <Text style={authStyles.label}>{t("testLogin.email")}</Text>
          <TextInput
            style={authStyles.input}
            value={email}
            onChangeText={setEmail}
            placeholder="nume@exemplu.ro"
            placeholderTextColor="#6B7178"
            keyboardType="email-address"
            autoCapitalize="none"
            autoComplete="email"
            textContentType="emailAddress"
          />
        </View>

        <View>
          <Text style={authStyles.label}>{t("testLogin.password")}</Text>
          <View style={{ flexDirection: "row", alignItems: "center" }}>
            <TextInput
              style={[authStyles.input, { flex: 1 }]}
              value={password}
              onChangeText={setPassword}
              placeholder="••••••••"
              placeholderTextColor="#6B7178"
              secureTextEntry={!showPassword}
              autoCapitalize="none"
              textContentType="password"
            />
            <Pressable
              onPress={() => setShowPassword((v) => !v)}
              style={{ position: "absolute", right: 12, padding: 8 }}
            >
              <Text style={authStyles.linkText}>{showPassword ? t("testLogin.hide") : t("testLogin.show")}</Text>
            </Pressable>
          </View>
        </View>

        {error ? <Text style={authStyles.error}>{error}</Text> : null}

        <Pressable
          style={[authStyles.button, !canSubmit && authStyles.buttonDisabled]}
          onPress={handleSignIn}
          disabled={!canSubmit}
        >
          {loading ? (
            <ActivityIndicator color="#161307" />
          ) : (
            <Text style={authStyles.buttonText}>{t("testLogin.submit")}</Text>
          )}
        </Pressable>

        {TEST_SIGNUP ? (
          <Pressable
            accessibilityRole="link"
            onPress={() => router.push("/dev-signup")}
            style={{ alignItems: "center", padding: 12 }}
          >
            <Text style={authStyles.linkText}>{t("testLogin.newAccount")}</Text>
          </Pressable>
        ) : null}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

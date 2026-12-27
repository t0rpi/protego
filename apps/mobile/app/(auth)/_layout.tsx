import { Stack } from "expo-router";
import { TEST_BUILD, TEST_SIGNUP } from "../../lib/test-build";

/**
 * Auth group layout. Explicit `initialRouteName` + declared screens
 * (2026-08-06 fix) — before the root layout's Stack.Protected refactor
 * (980e33b, logout crash fix), the whole app was one flat, unguarded
 * Stack, so whichever screen Expo Router happened to pick as "first"
 * inside this folder barely mattered in practice. Once `(auth)` became
 * its own Protected group with its own nested Stack, that ambiguity
 * became a real bug: without an explicit initial route, this group
 * could land on any auto-discovered screen — register.tsx or otp.tsx
 * instead of login.tsx — which also meant the dev-only login link
 * (login.tsx only) silently became unreachable. `login` must always be
 * the entry point; do not remove `initialRouteName` again.
 *
 * The build of the public test link (lib/test-build.ts) is the one
 * exception: there the entry point is the e-mail and password of a test
 * account, and the phone screens (which create an account for whoever
 * types a number) are not reachable at all.
 *
 * And the other way round: the e-mail and password screen and the
 * sample gallery exist only in that test build and on a developer's
 * machine. In a build that ships they are not reachable, not even by
 * typing their address or opening a `protego://` link to them.
 *
 * "Cont nou" with an e-mail and a password is narrower still: only the
 * test builds made for the team's phones have it (TEST_SIGNUP), not the
 * public test link, where a stranger must not be able to make an account.
 */
export default function AuthLayout() {
  return (
    <Stack screenOptions={{ headerShown: false }} initialRouteName={TEST_BUILD ? "dev-login" : "login"}>
      <Stack.Protected guard={!TEST_BUILD}>
        <Stack.Screen name="login" />
        <Stack.Screen name="register" />
        <Stack.Screen name="otp" />
      </Stack.Protected>
      <Stack.Protected guard={TEST_BUILD || __DEV__}>
        <Stack.Screen name="dev-login" />
        <Stack.Screen name="dev-gallery" />
      </Stack.Protected>
      <Stack.Protected guard={TEST_SIGNUP}>
        <Stack.Screen name="dev-signup" />
      </Stack.Protected>
    </Stack>
  );
}

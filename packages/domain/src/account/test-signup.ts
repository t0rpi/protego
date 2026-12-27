/**
 * "Cont nou" with an e-mail and a password, in the builds that go on
 * the team's phones while there is no SMS provider (the real way in is
 * the phone number with a code; founder, 2026-12-27: that stays off
 * until then). What the screen checks before it asks the server, and
 * how it says what the server answered.
 */
export const TEST_SIGNUP_PASSWORD_MIN = 8;

/** What was typed, as an address the server takes; null when it is not one. */
export function normalizeSignupEmail(typed: string): string | null {
  const clean = typed.trim().toLowerCase();
  if (clean.length > 254) return null;
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(clean) ? clean : null;
}

/**
 * Why the server did not make the account, as the app says it. The
 * codes are the sign-in service's own. Two of them are about the test
 * server and not about the person: it sends confirmation e-mails only
 * to the team's own addresses, and only a few an hour.
 */
export function testSignupProblemKey(code: string | null | undefined): string {
  switch (code) {
    case "weak_password":
      return "testSignup.problemPassword";
    case "user_already_exists":
    case "email_exists":
      return "testSignup.problemExists";
    case "email_address_invalid":
    case "validation_failed":
      return "testSignup.problemEmail";
    case "email_address_not_authorized":
    case "over_email_send_rate_limit":
      return "testSignup.problemNoMail";
    case "signup_disabled":
    case "email_provider_disabled":
      return "testSignup.problemClosed";
    case "over_request_rate_limit":
      return "testSignup.problemWait";
    default:
      return "testSignup.problemRetry";
  }
}

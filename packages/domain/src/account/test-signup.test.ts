import { describe, expect, it } from "vitest";
import {
  normalizeSignupEmail,
  testSignupProblemKey,
  TEST_SIGNUP_PASSWORD_MIN,
} from "./test-signup";

describe("normalizeSignupEmail", () => {
  it("keeps an address, without spaces around it and in small letters", () => {
    expect(normalizeSignupEmail("  Nume.Prenume@Exemplu.RO ")).toBe("nume.prenume@exemplu.ro");
  });

  it("refuses what is not an address", () => {
    for (const typed of [
      "",
      "nume",
      "nume@",
      "@exemplu.ro",
      "nume@exemplu",
      "nu me@exemplu.ro",
      "a@b.c",
    ]) {
      expect(normalizeSignupEmail(typed)).toBeNull();
    }
  });

  it("refuses an address longer than an address can be", () => {
    expect(normalizeSignupEmail(`${"a".repeat(250)}@exemplu.ro`)).toBeNull();
  });
});

describe("testSignupProblemKey", () => {
  it("says what the person can change", () => {
    expect(testSignupProblemKey("weak_password")).toBe("testSignup.problemPassword");
    expect(testSignupProblemKey("user_already_exists")).toBe("testSignup.problemExists");
    expect(testSignupProblemKey("email_address_invalid")).toBe("testSignup.problemEmail");
  });

  it("says when it is the test server and not the person", () => {
    expect(testSignupProblemKey("email_address_not_authorized")).toBe("testSignup.problemNoMail");
    expect(testSignupProblemKey("over_email_send_rate_limit")).toBe("testSignup.problemNoMail");
    expect(testSignupProblemKey("signup_disabled")).toBe("testSignup.problemClosed");
    expect(testSignupProblemKey("over_request_rate_limit")).toBe("testSignup.problemWait");
  });

  it("is 'try again' for anything it does not know", () => {
    expect(testSignupProblemKey(undefined)).toBe("testSignup.problemRetry");
    expect(testSignupProblemKey(null)).toBe("testSignup.problemRetry");
    expect(testSignupProblemKey("something_new")).toBe("testSignup.problemRetry");
  });
});

describe("TEST_SIGNUP_PASSWORD_MIN", () => {
  it("is the length the screen asks for", () => {
    expect(TEST_SIGNUP_PASSWORD_MIN).toBe(8);
  });
});

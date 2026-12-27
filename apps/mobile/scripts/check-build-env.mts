/**
 * Stops a phone build that would be wrong before it is made.
 *
 * Expo's build service runs this first (package.json, the
 * `eas-build-pre-install` script), with the build's settings in the
 * environment. It checks only what it can read there:
 *
 *  - the server's address and key and the payment key are present (a
 *    build without them opens to the "cannot start" screen at best);
 *  - a build that goes to the store (profile `production`, and
 *    `production-agent` for the agents' app) carries none of the test
 *    switches and no test payment key, and says which of the two apps
 *    it is;
 *  - every other build carries no live payment key, so a test build can
 *    never take real money;
 *  - a build that says which app it is says "client" or "agent".
 *
 * It prints the names of the settings, never their values.
 *
 *   node --experimental-strip-types scripts/check-build-env.mts
 *   node --experimental-strip-types scripts/check-build-env.mts --self-test
 */

type Env = Record<string, string | undefined>;

const REQUIRED = [
  "EXPO_PUBLIC_SUPABASE_URL",
  "EXPO_PUBLIC_SUPABASE_ANON_KEY",
  "EXPO_PUBLIC_STRIPE_PUBLISHABLE_KEY",
] as const;

/** Switches that exist for testing and must never be on in a build that ships. */
const TEST_SWITCHES = [
  "EXPO_PUBLIC_TEST_BUILD",
  "EXPO_PUBLIC_DEMO_TOOLS",
  "EXPO_PUBLIC_DEV_GALLERY",
  "EXPO_PUBLIC_TEST_SIGNUP",
] as const;

/** Which of the two apps a build is: "PROTEGO" for clients, "PROTEGO Agent" for agents. */
const APP_AUDIENCE = "EXPO_PUBLIC_APP_AUDIENCE";

/** The profiles whose builds go to the store: `production` and `production-<something>`. */
export function isShippingProfile(profile: string | undefined): boolean {
  return profile === "production" || (profile ?? "").startsWith("production-");
}

/** What is wrong with these settings for this build profile. Empty: nothing. */
export function buildEnvProblems(env: Env, profile: string | undefined): string[] {
  const problems: string[] = [];
  const value = (name: string) => (env[name] ?? "").trim();

  for (const name of REQUIRED) {
    if (!value(name)) problems.push(`${name} is not set for this build.`);
  }
  const url = value("EXPO_PUBLIC_SUPABASE_URL");
  if (url && !url.startsWith("https://"))
    problems.push("EXPO_PUBLIC_SUPABASE_URL must start with https://.");

  const stripeKey = value("EXPO_PUBLIC_STRIPE_PUBLISHABLE_KEY");
  if (stripeKey && !stripeKey.startsWith("pk_")) {
    problems.push(
      "EXPO_PUBLIC_STRIPE_PUBLISHABLE_KEY is not a publishable key (those start with pk_)."
    );
  }

  const audience = value(APP_AUDIENCE);
  if (audience && audience !== "client" && audience !== "agent") {
    problems.push(`${APP_AUDIENCE} must be "client" or "agent".`);
  }

  if (isShippingProfile(profile)) {
    if (!audience) {
      problems.push(
        `${APP_AUDIENCE} is not set: a build that ships is either the clients' app or the agents' app.`
      );
    }
    for (const name of TEST_SWITCHES) {
      if (value(name) === "1")
        problems.push(`${name} is on: a test switch must never be in the build that ships.`);
    }
    if (stripeKey.startsWith("pk_test_")) {
      problems.push(
        "EXPO_PUBLIC_STRIPE_PUBLISHABLE_KEY is a test key: the build that ships needs the live one."
      );
    }
  } else if (stripeKey.startsWith("pk_live_")) {
    problems.push(
      `EXPO_PUBLIC_STRIPE_PUBLISHABLE_KEY is a live key in the "${profile ?? "unnamed"}" profile: a test build must never take real money.`
    );
  }
  return problems;
}

function selfTest(): void {
  const good = {
    EXPO_PUBLIC_SUPABASE_URL: "https://example.invalid",
    EXPO_PUBLIC_SUPABASE_ANON_KEY: "anon",
    EXPO_PUBLIC_STRIPE_PUBLISHABLE_KEY: "pk_test_x",
  };
  const live = { ...good, EXPO_PUBLIC_STRIPE_PUBLISHABLE_KEY: "pk_live_x" };
  const client = { EXPO_PUBLIC_APP_AUDIENCE: "client" };
  const shipClient = { ...live, ...client };
  const cases: [string, Env, string | undefined, number][] = [
    [
      "a test build with everything set passes",
      { ...good, EXPO_PUBLIC_TEST_BUILD: "1" },
      "preview",
      0,
    ],
    ["nothing set: three things are missing", {}, "preview", 3],
    ["blank counts as missing", { ...good, EXPO_PUBLIC_SUPABASE_ANON_KEY: "  " }, "preview", 1],
    [
      "an address that is not https is refused",
      { ...good, EXPO_PUBLIC_SUPABASE_URL: "http://x" },
      "preview",
      1,
    ],
    [
      "a secret key in place of the publishable one is refused",
      { ...good, EXPO_PUBLIC_STRIPE_PUBLISHABLE_KEY: "sk_test_x" },
      "preview",
      1,
    ],
    ["a test build with a live payment key is refused", live, "preview", 1],
    ["so is a development build", live, "development", 1],
    ["and a build with no profile name", live, undefined, 1],
    ["the shipping build with the live key passes", shipClient, "production", 0],
    ["the shipping build with a test payment key is refused", { ...good, ...client }, "production", 1],
    [
      "the shipping build with the test switch is refused",
      { ...shipClient, EXPO_PUBLIC_TEST_BUILD: "1" },
      "production",
      1,
    ],
    [
      "each test switch counts",
      {
        ...shipClient,
        EXPO_PUBLIC_TEST_BUILD: "1",
        EXPO_PUBLIC_DEMO_TOOLS: "1",
        EXPO_PUBLIC_DEV_GALLERY: "1",
        EXPO_PUBLIC_TEST_SIGNUP: "1",
      },
      "production",
      4,
    ],
    [
      "a switch that is present but off is fine",
      { ...shipClient, EXPO_PUBLIC_TEST_BUILD: "0" },
      "production",
      0,
    ],
    ["the agents' shipping build passes too", { ...live, EXPO_PUBLIC_APP_AUDIENCE: "agent" }, "production-agent", 0],
    [
      "and is held to the same rules as the clients' one",
      { ...good, EXPO_PUBLIC_APP_AUDIENCE: "agent", EXPO_PUBLIC_TEST_BUILD: "1" },
      "production-agent",
      2,
    ],
    ["a shipping build that does not say which app it is, is refused", live, "production", 1],
    ["a test build may say nothing: one door for both", { ...good, EXPO_PUBLIC_TEST_BUILD: "1" }, "development", 0],
    [
      "a test build for the agents' phones passes",
      { ...good, EXPO_PUBLIC_TEST_BUILD: "1", EXPO_PUBLIC_TEST_SIGNUP: "1", EXPO_PUBLIC_APP_AUDIENCE: "agent" },
      "preview-agent",
      0,
    ],
    ["an app name it does not know is refused", { ...good, EXPO_PUBLIC_APP_AUDIENCE: "agents" }, "preview", 1],
  ];
  let failed = 0;
  for (const [name, env, profile, expected] of cases) {
    const got = buildEnvProblems(env, profile).length;
    const ok = got === expected;
    if (!ok) failed += 1;
    console.log(
      `${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : ` (expected ${expected}, got ${got})`}`
    );
  }
  // The words never carry a value.
  const said = buildEnvProblems({ ...live, EXPO_PUBLIC_SUPABASE_ANON_KEY: "" }, "preview").join(
    " "
  );
  const quiet = !said.includes("pk_live_x") && !said.includes("example.invalid");
  if (!quiet) failed += 1;
  console.log(`${quiet ? "ok  " : "FAIL"} the messages name the settings and never show a value`);
  console.log(`${cases.length + 1 - failed}/${cases.length + 1} passed`);
  if (failed > 0) process.exit(1);
}

if (process.argv.includes("--self-test")) {
  selfTest();
} else {
  const profile = process.env.EAS_BUILD_PROFILE;
  const problems = buildEnvProblems(process.env, profile);
  if (problems.length > 0) {
    console.error(
      `\nPROTEGO: this build (profile "${profile ?? "unnamed"}") is not made, because:`
    );
    for (const problem of problems) console.error(`  - ${problem}`);
    console.error(
      "\nThe settings are in the Expo project, under Environment variables, one set per environment.\n"
    );
    process.exit(1);
  }
  console.log(`PROTEGO: build settings for profile "${profile ?? "unnamed"}" look right.`);
}

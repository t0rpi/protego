/**
 * A build made for the public test link (founder decision of
 * 2026-12-06): the client's and the agent's screens opened from a
 * phone's browser, on the test server, with test money.
 *
 * What it changes, all of it in one place so it can be found again:
 *  - every screen carries a visible "test version" strip
 *    (lib/test-build-banner.tsx);
 *  - the only way in is the e-mail and password of a test account
 *    (app/(auth)/_layout.tsx): no registration, no SMS code.
 *
 * Why: until the operating company holds its licence (Legea 333/2003)
 * no real client and no real mission may come out of anything we put
 * online. A link that anyone can open must say what it is and must not
 * let a stranger book.
 *
 * On only in builds that set EXPO_PUBLIC_TEST_BUILD=1 (the hosting
 * project of the test link). Never set it in a store build: it is on
 * the launch-gate checklist, next to EXPO_PUBLIC_DEMO_TOOLS.
 */
export const TEST_BUILD = process.env.EXPO_PUBLIC_TEST_BUILD === "1";

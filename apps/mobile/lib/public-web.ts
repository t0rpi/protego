/**
 * The public web address of PROTEGO: where a link sent to someone
 * outside the app opens (a shared mission, a Shield circle link).
 *
 * It comes from configuration (EXPO_PUBLIC_WEB_URL). The fallback is the
 * domain the company owns. Until 2026-12-05 the two places that build
 * such links had their own fallbacks, on domains that are not ours
 * (app.protego.ro, protego.app): a link with a share token would have
 * opened on someone else's site.
 */
export const PUBLIC_WEB_URL = (process.env.EXPO_PUBLIC_WEB_URL ?? "https://app.protegoapp.ro").replace(/\/+$/, "");

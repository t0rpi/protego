/**
 * The public web address of PROTEGO: where a link sent to someone
 * outside the app opens (a shared mission, a Shield circle link).
 *
 * It comes from configuration (EXPO_PUBLIC_WEB_URL). The fallback is the
 * address where those pages are actually served: they belong to the
 * Next.js app (apps/web: /mission-share/<token>, /s/<token>), which is
 * deployed at dispecer.protegoapp.ro. The mobile web app at
 * app.protegoapp.ro has no such routes.
 *
 * History, so the same mistakes are not made a third time. Until
 * 2026-12-05 the two places that build such links had their own
 * fallbacks, on domains that are not ours (app.protego.ro, protego.app):
 * a link with a share token would have opened on someone else's site.
 * From then until 2026-12-06 the fallback was app.protegoapp.ro: ours,
 * but a build without the variable (a local run) produced links that
 * opened on "page not found". Found at the first live test with a real
 * link.
 */
export const PUBLIC_WEB_URL = (process.env.EXPO_PUBLIC_WEB_URL ?? "https://dispecer.protegoapp.ro").replace(/\/+$/, "");

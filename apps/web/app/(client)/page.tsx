import { redirect } from "next/navigation";

/**
 * "/" on the dispatcher site. There is no client website here (the
 * client's screens are the app, apps/mobile, also served on the web), so
 * the bare address goes to the console; signed out, the console sends on
 * to the sign-in page. Until 2026-12-06 this was the M0 placeholder
 * line, which is what anyone typing the address would have seen.
 */
export default function RootPage() {
  redirect("/dispatcher/console");
}

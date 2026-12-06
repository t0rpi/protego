import type { Metadata } from "next";
import { ShieldShareClient } from "./shield-share-client";

/**
 * The address of this page contains the share token: keep it out of
 * search engines and out of the Referer header of any link followed
 * from it.
 */
export const metadata: Metadata = {
  title: "PROTEGO · locație partajată",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

/**
 * Public, unauthenticated Shield share page: what a trusted contact
 * opens from the link the app builds in shield/circle.tsx
 * (`<public web address>/s/<token>`), sent by hand or created when an
 * SOS fires or a Walk With Me check-in is missed. No login and no role
 * guard: the token (shield_share_links,
 * supabase/migrations/20260731140003_trusted_circle.sql) is the whole
 * access control, read only through get_shared_shield_status().
 */
export default async function ShieldSharePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return <ShieldShareClient token={token} />;
}

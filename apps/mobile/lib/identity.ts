import { useCallback, useEffect, useState } from "react";
import { identityState, type IdentityState } from "@protego/domain";
import { supabase } from "./supabase";

export interface IdentityStatus {
  /** Null until the server has answered once. */
  state: IdentityState | null;
  /** What the dispatch office wrote when it refused the photos. */
  note: string | null;
  /** Asks the server again. */
  refresh: () => Promise<void>;
}

/** How often a waiting screen asks whether the office has decided. */
const WAITING_POLL_MS = 5000;

/**
 * Where the signed-in client stands with the identity check: the
 * account's level and its newest request, read together (the rule that
 * puts them in one word is identityState, in @protego/domain).
 *
 * With `watch`, a screen that is waiting for the office ("pending")
 * asks again every few seconds, so the approval shows without the
 * client leaving and coming back. An answer that fails changes nothing:
 * what was known stays on the screen.
 */
export function useIdentityStatus(
  userId: string | null | undefined,
  options?: { watch?: boolean }
): IdentityStatus {
  const [known, setKnown] = useState<{
    userId: string;
    state: IdentityState;
    note: string | null;
  } | null>(null);
  const watch = options?.watch === true;

  const refresh = useCallback(async () => {
    if (!userId) return;
    const [profile, latest] = await Promise.all([
      supabase.from("profiles").select("verification_level").eq("id", userId).single(),
      supabase
        .from("identity_verifications")
        .select("status, reviewer_note")
        .eq("user_id", userId)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle(),
    ]);
    if (profile.error || !profile.data || latest.error) return;
    const state = identityState(profile.data.verification_level, latest.data);
    setKnown({
      userId,
      state,
      note: state === "rejected" ? (latest.data?.reviewer_note ?? null) : null,
    });
  }, [userId]);

  useEffect(() => {
    // Asked right after the screen is drawn, not while it is being drawn.
    const first = setTimeout(() => void refresh(), 0);
    return () => clearTimeout(first);
  }, [refresh]);

  const current = known && known.userId === userId ? known : null;
  const waiting = watch && current?.state === "pending";
  useEffect(() => {
    if (!waiting) return;
    const interval = setInterval(() => void refresh(), WAITING_POLL_MS);
    return () => clearInterval(interval);
  }, [waiting, refresh]);

  return { state: current?.state ?? null, note: current?.note ?? null, refresh };
}

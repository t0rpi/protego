"use client";

import { useEffect, useState } from "react";
import { createClient } from "../supabase/client";

const POLL_MS = 5000;

export type SharedStatusRpc = "get_shared_mission_status" | "get_shared_shield_status";

export interface SharedStatusState<T> {
  /** Last answer the server gave; stays on screen through a failed poll. */
  status: T | null;
  /** True while the most recent poll failed (no network, server down). */
  failed: boolean;
}

/**
 * Polls one of the two token-only read functions. The token is the
 * whole access control (both functions are granted to `anon` and return
 * the minimum a trusted contact needs); nothing else is read here.
 */
export function useSharedStatus<T extends { status: string }>(
  rpc: SharedStatusRpc,
  token: string
): SharedStatusState<T> {
  const [state, setState] = useState<SharedStatusState<T>>({ status: null, failed: false });

  useEffect(() => {
    const supabase = createClient();
    let cancelled = false;

    async function poll() {
      const { data, error } = await supabase.rpc(rpc, { p_token: token });
      if (cancelled) return;
      if (error || !data) {
        setState((previous) => ({ status: previous.status, failed: true }));
        return;
      }
      setState({ status: data as unknown as T, failed: false });
    }

    poll();
    const interval = setInterval(poll, POLL_MS);
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, [rpc, token]);

  return state;
}

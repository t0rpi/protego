import { useEffect, useRef, useState } from "react";
import { useRouter } from "expo-router";
import { useTranslation } from "react-i18next";
import { supabase } from "../../../lib/supabase";
import { useAuth } from "../../../lib/auth-context";
import { showNotice } from "../../../lib/notice";
import { ShieldView } from "../../../screens/client/ShieldView";

/**
 * Shield tab home (design `shield.*`, HANDOFF.md Sec3 SOSButton spec: hold
 * 3s, release = cancel, Disclaimer112 always visible). No real GPS
 * package is installed in this app yet (M4's agent tracking screen
 * already disclosed the same gap and used a fixed mock coordinate near
 * Oradea) — Shield's location reporting follows that same precedent
 * rather than introducing a new native dependency for this milestone.
 *
 * This file owns the hold timer and the alert; what the tab LOOKS like
 * is screens/client/ShieldView.tsx, built from the design's `s-shield`
 * screen (design pass C, 2026-12-03).
 */
const MOCK_LAT = 47.0465;
const MOCK_LNG = 21.9189;
const HOLD_MS = 3000;

export default function ShieldHomeScreen() {
  const { t } = useTranslation();
  const router = useRouter();
  const { session } = useAuth();
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [holding, setHolding] = useState(false);
  const [countdown, setCountdown] = useState(3);
  const [triggering, setTriggering] = useState(false);
  const holdTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const tickTimer = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => {
    supabase.rpc("is_shield_public_enabled").then(({ data }) => setEnabled(Boolean(data)));
  }, []);

  function clearTimers() {
    if (holdTimer.current) clearTimeout(holdTimer.current);
    if (tickTimer.current) clearInterval(tickTimer.current);
    holdTimer.current = null;
    tickTimer.current = null;
  }

  function startHold() {
    if (!enabled || triggering) return;
    setHolding(true);
    setCountdown(3);
    tickTimer.current = setInterval(() => {
      setCountdown((c) => (c > 1 ? c - 1 : c));
    }, 1000);

    holdTimer.current = setTimeout(async () => {
      clearTimers();
      setTriggering(true);
      const { data, error } = await supabase.rpc("trigger_shield_sos", {
        p_lat: MOCK_LAT,
        p_lng: MOCK_LNG,
      });
      setTriggering(false);
      setHolding(false);
      if (error) {
        showNotice(t("common.errorTitle"), error.message);
        return;
      }
      router.push({ pathname: "/shield/sos-active", params: { eventId: data as string } });
    }, HOLD_MS);
  }

  function cancelHold() {
    clearTimers();
    setHolding(false);
  }

  if (!session) return null;

  return (
    <ShieldView
      enabled={enabled}
      holding={holding}
      countdown={countdown}
      triggering={triggering}
      onHoldStart={startHold}
      onHoldEnd={cancelHold}
      onOpenTool={(tool) => router.push(`/shield/${tool}`)}
    />
  );
}

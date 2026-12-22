import { useCallback, useEffect, useRef, useState } from "react";
import { useFocusEffect, useRouter } from "expo-router";
import { useTranslation } from "react-i18next";
import { supabase } from "../../../lib/supabase";
import { useAuth } from "../../../lib/auth-context";
import { showNotice } from "../../../lib/notice";
import { getCurrentDevicePosition } from "../../../lib/gps-location";
import { ShieldView } from "../../../screens/client/ShieldView";

/**
 * Shield tab home (design `shield.*`, HANDOFF.md Sec3 SOSButton spec: hold
 * 3s, release = cancel, Disclaimer112 always visible).
 *
 * The alert carries the place the phone is in, or no place at all. It
 * used to carry a fixed point in Oradea, left from before the app could
 * read a position: a dispatcher would have been looking at the wrong
 * street (found on 2026-12-18). The position is asked for when the hold
 * begins, without putting a permission question on the screen in that
 * moment, and is waited for one second at most. Whether the alert would
 * go with a place is said under the button beforehand, with a way to
 * turn the location on.
 *
 * This file owns the hold timer and the alert; what the tab LOOKS like
 * is screens/client/ShieldView.tsx, built from the design's `s-shield`
 * screen (design pass C, 2026-12-03).
 */
const HOLD_MS = 3000;
const POSITION_WAIT_MS = 1000;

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
  // The phone's position, asked for when the hold begins.
  const ownPosition = useRef<Promise<{ lat: number; lng: number } | null> | null>(null);
  // An alert sent now would go without a place: said under the button.
  const [locationOff, setLocationOff] = useState(false);

  // Each time the tab is opened: can the place be read, without asking?
  useFocusEffect(
    useCallback(() => {
      let cancelled = false;
      getCurrentDevicePosition({ quiet: true }).then(
        (result) => {
          if (!cancelled) setLocationOff(result.status !== "ok");
        },
        () => {
          if (!cancelled) setLocationOff(true);
        }
      );
      return () => {
        cancelled = true;
      };
    }, [])
  );

  // "Pornește locația": the one place the permission question is asked.
  async function enableLocation() {
    try {
      const result = await getCurrentDevicePosition();
      setLocationOff(result.status !== "ok");
    } catch {
      setLocationOff(true);
    }
  }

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
    ownPosition.current = getCurrentDevicePosition({ fresh: true, quiet: true }).then(
      (result) => (result.status === "ok" ? { lat: result.lat, lng: result.lng } : null),
      () => null
    );
    tickTimer.current = setInterval(() => {
      setCountdown((c) => (c > 1 ? c - 1 : c));
    }, 1000);

    holdTimer.current = setTimeout(async () => {
      clearTimers();
      setTriggering(true);
      // The alert does not wait for a position that is slow to come.
      const own = await Promise.race([
        ownPosition.current ?? Promise.resolve(null),
        new Promise<null>((resolve) => setTimeout(() => resolve(null), POSITION_WAIT_MS)),
      ]);
      const { data, error } = await supabase.rpc(
        "trigger_shield_sos",
        own ? { p_lat: own.lat, p_lng: own.lng } : {}
      );
      setTriggering(false);
      setHolding(false);
      if (error) {
        showNotice(t("common.errorTitle"), error.message);
        return;
      }
      router.push({
        pathname: "/shield/sos-active",
        params: { eventId: data as string, loc: own ? "own" : "none" },
      });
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
      locationOff={locationOff}
      onEnableLocation={enableLocation}
      onHoldStart={startHold}
      onHoldEnd={cancelHold}
      onOpenTool={(tool) => router.push(`/shield/${tool}`)}
    />
  );
}

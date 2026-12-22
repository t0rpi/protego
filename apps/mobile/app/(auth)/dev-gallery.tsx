import { Redirect, useLocalSearchParams } from "expo-router";
import { HomeView } from "../../screens/client/HomeView";
import { ShieldView } from "../../screens/client/ShieldView";

/**
 * Design gallery: one screen's VIEW, filled with sample data — no
 * account, no backend. It exists so a screen can be put next to its
 * design (design/claude-design-export/ui_kits) and compared, state by
 * state, including states that are awkward to reach for real (a mission
 * in progress, Shield switched off, the SOS hold mid-count).
 *
 *   /dev-gallery?screen=home&variant=busy
 *
 * Only builds that set EXPO_PUBLIC_DEV_GALLERY=1 show it; every other
 * build, including anything that ships, redirects to the login screen.
 * It lives in the (auth) group because that is the group reachable
 * without a session. Sample names are the design's own ("Ana").
 */
const noop = () => {};

export default function DevGalleryScreen() {
  const { screen, variant } = useLocalSearchParams<{ screen?: string; variant?: string }>();

  if (process.env.EXPO_PUBLIC_DEV_GALLERY !== "1") {
    return <Redirect href="/login" />;
  }

  if (screen === "shield") {
    return (
      <ShieldView
        enabled={variant === "off" ? false : true}
        holding={variant === "holding"}
        countdown={2}
        triggering={variant === "sending"}
        locationOff={variant === "nolocation"}
        onEnableLocation={noop}
        onHoldStart={noop}
        onHoldEnd={noop}
        onOpenTool={noop}
      />
    );
  }

  return (
    <HomeView
      fullName={variant === "noname" ? null : "Ana M."}
      hour={variant === "morning" ? 8 : 20}
      city="Oradea"
      shieldAvailable
      activeMission={variant === "busy" ? { status: "enroute" } : null}
      needsIdentityCheck={variant === "busy" || variant === "noname"}
      onOpenProfile={noop}
      onOpenMission={noop}
      onVerifyIdentity={noop}
      onBookService={noop}
      onBookSituation={noop}
      onOpenShield={noop}
    />
  );
}

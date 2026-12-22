export { tokens } from "./tokens";
export type { ProtegoTokens } from "./tokens";

// Component library (design/HANDOFF.md §3), Pass A (2026-08-04): the
// highest-reuse primitives, applied to the tab bar + a few exemplar
// screens first. SOSButton, OptionCard, Counter, TopBar/Stepper,
// ServiceCard/AgentCard/TrustBar, Toast/Timeline/EmptyState/Skeleton
// are later passes (see that work's own commit notes) — today's
// screens keep using tokens directly until each is migrated. The Map
// slot (§6) was added in Pass B (2026-08-07).
export { Button } from "./components/Button";
export type { ButtonVariant, ButtonSize } from "./components/Button";
export { Card, RowLine } from "./components/Card";
export { Badge } from "./components/Badge";
export type { BadgeTone } from "./components/Badge";
export { StatusPill } from "./components/StatusPill";
export type { MissionDisplayStatus } from "./components/StatusPill";
export { Disclaimer112 } from "./components/Disclaimer112";
export { QuoteBox } from "./components/QuoteBox";
export { Chip } from "./components/Chip";
export { Field } from "./components/Field";
export { TabBar } from "./components/TabBar";
export type { TabBarItem } from "./components/TabBar";
export { Map } from "./components/Map";
export type { MapMarker, MapMarkerKind, MapProps } from "./components/Map";
export { PickupMap } from "./components/PickupMap";
export type { PickupMapProps } from "./components/PickupMap";
// The real map (a browser, with a key): each app hands its key over at boot.
export { configureMaps } from "./maps/config";
export { Skeleton, CardSkeleton } from "./components/Skeleton";

// Design pass C (2026-12-03): typography on the real fonts, and the
// components the client screens were still missing. Source of truth:
// design/claude-design-export/ (tokens/components.css, ui_kits/client).
export { fontFamily, ui, display, tracking } from "./typography";
export type { UiWeight, DisplayWeight } from "./typography";
export { webOnly } from "./web";
export { Wordmark } from "./components/Wordmark";
export { SectionLabel, Eyebrow } from "./components/Labels";
export { ServiceCard } from "./components/ServiceCard";
export { SituationTile } from "./components/SituationTile";
export { TrustBar, TrustBarStrong } from "./components/TrustBar";
export { SOSButton } from "./components/SOSButton";
export { HoldPressable } from "./components/HoldPressable";
export { Banner } from "./components/Banner";
export type { BannerTone } from "./components/Banner";
export { TopBar, BackButton, Stepper } from "./components/TopBar";
export { OptionCard, Counter } from "./components/OptionCard";

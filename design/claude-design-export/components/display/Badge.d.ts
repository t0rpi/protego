import * as React from "react";
/** Small pill badge. Gold = credentials; ok/warn/danger = document states; neutral = meta. */
export interface BadgeProps {
  tone?: "gold" | "ok" | "warn" | "danger" | "neutral";
  /** prefix a ✓ */
  check?: boolean;
  children?: React.ReactNode;
  style?: React.CSSProperties;
}
export declare function Badge(props: BadgeProps): JSX.Element;

import * as React from "react";
/** Floating status pill (map overlay / list rows). Blurred dark capsule, colored dot + text by mission status. */
export interface StatusPillProps {
  /** confirmed | enroute | arrived | active | done | review | sos — review renders calm gold, NEVER red */
  status?: "confirmed" | "enroute" | "arrived" | "active" | "done" | "review" | "sos";
  children?: React.ReactNode;
  style?: React.CSSProperties;
}
export declare function StatusPill(props: StatusPillProps): JSX.Element;

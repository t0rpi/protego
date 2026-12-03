import * as React from "react";
/** Assigned-agent identity card: photo/monogram, name, rating, credential badges. */
export interface AgentCardProps {
  name: React.ReactNode;
  /** Cinzel monogram fallback when no photo, e.g. "AD" */
  initials?: string;
  photo?: string;
  /** e.g. "4,97" */
  rating?: React.ReactNode;
  missions?: number;
  /** credential badge labels, each gets a ✓ */
  badges?: string[];
  children?: React.ReactNode;
  style?: React.CSSProperties;
}
export declare function AgentCard(props: AgentCardProps): JSX.Element;

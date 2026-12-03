import * as React from "react";
/** Centered empty state: gold-dim icon disc, title, short explanation, optional action. */
export interface EmptyStateProps {
  icon?: React.ReactNode;
  title: React.ReactNode;
  desc?: React.ReactNode;
  action?: React.ReactNode;
  style?: React.CSSProperties;
}
export declare function EmptyState(props: EmptyStateProps): JSX.Element;

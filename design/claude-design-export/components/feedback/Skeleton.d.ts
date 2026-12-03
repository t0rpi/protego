import * as React from "react";
/** Loading shimmer placeholder. variant: line | row | card | circle. */
export interface SkeletonProps {
  variant?: "line" | "row" | "card" | "circle";
  width?: number | string;
  height?: number | string;
  count?: number;
  style?: React.CSSProperties;
}
export declare function Skeleton(props: SkeletonProps): JSX.Element;

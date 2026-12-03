import * as React from "react";
export interface TimelineStep { title: React.ReactNode; meta?: React.ReactNode; state?: "done" | "now" | "todo"; }
/** Vertical mission-status timeline: gold filled dots (done), ringed dot (now), dim (todo). */
export interface TimelineProps {
  steps: TimelineStep[];
  style?: React.CSSProperties;
}
export declare function Timeline(props: TimelineProps): JSX.Element;

import * as React from "react";
/** Thin segmented progress bar for the booking flow (gold = completed/current). */
export interface StepperProps {
  /** total steps */
  steps?: number;
  /** 1-based current step */
  current?: number;
  /** aria-label override */
  label?: string;
}
export declare function Stepper(props: StepperProps): JSX.Element;

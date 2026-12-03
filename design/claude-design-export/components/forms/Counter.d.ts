import * as React from "react";
/** Numeric stepper (− value +). 46px buttons, disabled at bounds. */
export interface CounterProps {
  value?: number;
  min?: number;
  max?: number;
  onChange?: (next: number) => void;
  /** aria-label for the group, e.g. "Număr agenți" */
  label?: string;
}
export declare function Counter(props: CounterProps): JSX.Element;

import * as React from "react";
/** Round red SOS button. The ONLY red action in the app. Any surface showing it must also show Disclaimer112. */
export interface SOSButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  /** "md" 58px (floating on map) | "lg" 140px (Shield tab hero) */
  size?: "md" | "lg";
  label?: string;
  /** small secondary line, e.g. "ține apăsat" */
  sublabel?: string;
}
export declare function SOSButton(props: SOSButtonProps): JSX.Element;

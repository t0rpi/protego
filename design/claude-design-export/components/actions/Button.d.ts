import * as React from "react";
/** Primary action button. Gold gradient = the ONE main action per screen; ghost for secondary; danger reserved for SOS/destructive. */
export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  /** "primary" (gold, default) | "ghost" | "danger" */
  variant?: "primary" | "ghost" | "danger";
  /** "sm" for inline/compact contexts; default is full-width CTA */
  size?: "sm";
  /** shows spinner, disables interaction */
  loading?: boolean;
  disabled?: boolean;
  children?: React.ReactNode;
}
export declare function Button(props: ButtonProps): JSX.Element;

import * as React from "react";
/** Selectable option row with title, description and optional right-aligned price. Radio-card pattern (mobility, payment method). */
export interface OptionCardProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  title: React.ReactNode;
  desc?: React.ReactNode;
  /** right-aligned gold price/meta, e.g. "inclus", "−40 lei/h" */
  price?: React.ReactNode;
  selected?: boolean;
  /** optional leading node (icon) */
  children?: React.ReactNode;
}
export declare function OptionCard(props: OptionCardProps): JSX.Element;

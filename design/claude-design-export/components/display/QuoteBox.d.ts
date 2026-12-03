import * as React from "react";
/** Hero price box — warm gold-tinted gradient, 40px total. Pair with a Card of RowLine breakdown below. */
export interface QuoteBoxProps {
  /** gold uppercase eyebrow, e.g. "Protect Ride · Oradea" */
  eyebrow?: React.ReactNode;
  total: React.ReactNode;
  currency?: string;
  note?: React.ReactNode;
  children?: React.ReactNode;
  style?: React.CSSProperties;
}
export declare function QuoteBox(props: QuoteBoxProps): JSX.Element;

import * as React from "react";
/** Label/value row inside a Card; rows self-divide with a 1px border. */
export interface RowLineProps {
  label: React.ReactNode;
  value: React.ReactNode;
  /** bold both sides (totals) */
  strong?: boolean;
  /** gold heavy value (prices, codes) */
  gold?: boolean;
}
export declare function RowLine(props: RowLineProps): JSX.Element;

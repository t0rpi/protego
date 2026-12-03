import * as React from "react";
/** Graphite surface card: 1px border, r 16, padding 16. The default container. */
export interface CardProps extends React.HTMLAttributes<HTMLDivElement> {
  children?: React.ReactNode;
}
export declare function Card(props: CardProps): JSX.Element;

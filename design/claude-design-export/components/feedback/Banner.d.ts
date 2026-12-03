import * as React from "react";
/** Inline state banner: error / success / warn / review / info. "review" is the high-risk "în verificare" treatment — calm gold, never red. */
export interface BannerProps {
  tone?: "error" | "success" | "warn" | "review" | "info";
  title?: React.ReactNode;
  children?: React.ReactNode;
  /** optional action node (small ghost Button) */
  action?: React.ReactNode;
  style?: React.CSSProperties;
}
export declare function Banner(props: BannerProps): JSX.Element;

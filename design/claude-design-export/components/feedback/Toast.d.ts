import * as React from "react";
/** Transient confirmation capsule. Presentational — parent controls show + timeout. Center it fixed above the tab bar. */
export interface ToastProps {
  show?: boolean;
  children?: React.ReactNode;
  style?: React.CSSProperties;
}
export declare function Toast(props: ToastProps): JSX.Element;

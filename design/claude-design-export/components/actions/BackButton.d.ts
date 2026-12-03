import * as React from "react";
/** 38px square icon button; default chevron-left. Pass children to swap the icon (close X, share, etc.). */
export interface BackButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  /** aria-label; default "Înapoi" */
  label?: string;
  children?: React.ReactNode;
}
export declare function BackButton(props: BackButtonProps): JSX.Element;

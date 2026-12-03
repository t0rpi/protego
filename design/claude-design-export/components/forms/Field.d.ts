import * as React from "react";
/** Text input in a graphite capsule. Border goes gold on focus, red + message on error. */
export interface FieldProps extends React.InputHTMLAttributes<HTMLInputElement> {
  /** leading 9px dot: "gold" (origin) | "dim" (destination) | any CSS color */
  dot?: string;
  /** leading icon node (alternative to dot) */
  icon?: React.ReactNode;
  /** error message string (shows below) or true (border only) */
  error?: string | boolean;
  style?: React.CSSProperties;
  inputRef?: React.Ref<HTMLInputElement>;
}
export declare function Field(props: FieldProps): JSX.Element;

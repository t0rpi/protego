import * as React from "react";
/** Screen header: optional back button + 17px title + optional right slot. */
export interface TopBarProps {
  title: React.ReactNode;
  onBack?: () => void;
  right?: React.ReactNode;
}
export declare function TopBar(props: TopBarProps): JSX.Element;

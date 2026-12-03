import * as React from "react";
export interface TabItem { icon?: React.ReactNode; label: React.ReactNode; }
/** Bottom tab bar (3–4 tabs). Active tab = gold. Safe-area aware. */
export interface TabBarProps {
  tabs: TabItem[];
  activeIndex?: number;
  onSelect?: (index: number) => void;
}
export declare function TabBar(props: TabBarProps): JSX.Element;

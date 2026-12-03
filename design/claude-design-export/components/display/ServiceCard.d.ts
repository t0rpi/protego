import * as React from "react";
/** Home service entry: 52px gold-dim icon tile + title + description + chevron. */
export interface ServiceCardProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  icon?: React.ReactNode;
  title: React.ReactNode;
  desc?: React.ReactNode;
}
export declare function ServiceCard(props: ServiceCardProps): JSX.Element;

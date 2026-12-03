import React from "react";
export function Badge({ tone = "gold", check = false, children, style }) {
  return <span className={"pg-badge pg-badge--" + tone} style={style}>{check ? "✓ " : ""}{children}</span>;
}

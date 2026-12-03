import React from "react";
export function Card({ children, style, ...rest }) {
  return <div className="pg-card" style={style} {...rest}>{children}</div>;
}

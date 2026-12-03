import React from "react";
export function Toast({ show = true, children, style }) {
  return (
    <div className={"pg-toast" + (show ? "" : " pg-toast--hidden")} role="status" aria-live="polite" style={style}>{children}</div>
  );
}

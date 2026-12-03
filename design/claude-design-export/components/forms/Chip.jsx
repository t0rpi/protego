import React from "react";
export function Chip({ selected = false, disabled = false, children, ...rest }) {
  return (
    <button className={"pg-chip" + (selected ? " pg-chip--sel" : "")}
      disabled={disabled} aria-pressed={selected} {...rest}>{children}</button>
  );
}

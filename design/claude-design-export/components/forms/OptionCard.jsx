import React from "react";
export function OptionCard({ title, desc, price, selected = false, children, ...rest }) {
  return (
    <button className={"pg-opt" + (selected ? " pg-opt--sel" : "")} aria-pressed={selected} {...rest}>
      {children}
      <span style={{ minWidth: 0 }}>
        <span className="t4">{title}</span>
        {desc && <span className="tp">{desc}</span>}
      </span>
      {price && <span className="pg-price">{price}</span>}
    </button>
  );
}

import React from "react";
export function QuoteBox({ eyebrow, total, currency = "RON", note, children, style }) {
  return (
    <div className="pg-quotebox" style={style}>
      {eyebrow && <div className="pg-eyebrow">{eyebrow}</div>}
      <div className="total" style={{ marginTop: 8 }}>{total} <small>{currency}</small></div>
      {note && <p className="pg-note" style={{ marginTop: 6 }}>{note}</p>}
      {children}
    </div>
  );
}

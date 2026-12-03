import React from "react";
const TONES = {
  confirmed: "var(--status-confirmed)",
  enroute: "var(--status-confirmed)",
  arrived: "var(--status-active)",
  active: "var(--status-active)",
  done: "var(--status-done)",
  review: "var(--status-review)",
  sos: "var(--status-sos)",
};
export function StatusPill({ status = "active", children, style }) {
  return (
    <span className="pg-pill" role="status" style={{ color: TONES[status] || "var(--gold-hi)", ...style }}>
      <span className="pg-pilldot" aria-hidden="true"></span>
      {children}
    </span>
  );
}

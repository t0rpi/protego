import React from "react";
export function RowLine({ label, value, strong = false, gold = false }) {
  return (
    <div className="pg-rowline">
      <span className="l" style={strong ? { fontWeight: 700, color: "var(--text-primary)" } : undefined}>{label}</span>
      <span style={gold ? { color: "var(--gold-hi)", fontWeight: 800 } : strong ? { fontWeight: 800 } : undefined}>{value}</span>
    </div>
  );
}

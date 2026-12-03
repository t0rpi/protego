import React from "react";
export function EmptyState({ icon, title, desc, action, style }) {
  return (
    <div className="pg-empty" style={style}>
      {icon && <div className="ic">{icon}</div>}
      <h4>{title}</h4>
      {desc && <p>{desc}</p>}
      {action && <div style={{ marginTop: 16, display: "flex", justifyContent: "center" }}>{action}</div>}
    </div>
  );
}

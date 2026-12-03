import React from "react";
export function ServiceCard({ icon, title, desc, ...rest }) {
  return (
    <button className="pg-svc" {...rest}>
      <span className="ic">{icon}</span>
      <span style={{ minWidth: 0 }}>
        <span className="t3">{title}</span>
        {desc && <span className="tp">{desc}</span>}
      </span>
      <span className="go" aria-hidden="true">›</span>
    </button>
  );
}

import React from "react";
import { Badge } from "./Badge";
export function AgentCard({ name, initials, photo, rating, missions, badges = [], children, style }) {
  return (
    <div className="pg-agentcard" style={style}>
      <div className="ph">{photo ? <img src={photo} alt={"Fotografie " + name} /> : initials}</div>
      <div style={{ minWidth: 0 }}>
        <h3>{name}</h3>
        {rating != null && (
          <div className="pg-stars" aria-label={"Rating " + rating + " din 5"}>★★★★★ <span className="meta">{rating}{missions != null ? " · " + missions + " misiuni" : ""}</span></div>
        )}
        {badges.length > 0 && (
          <div>{badges.map((b, i) => <Badge key={i} check style={{ margin: "6px 6px 0 0", borderColor: "var(--border-gold)" }}>{b}</Badge>)}</div>
        )}
        {children}
      </div>
    </div>
  );
}

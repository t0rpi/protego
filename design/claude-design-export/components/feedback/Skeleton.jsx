import React from "react";
export function Skeleton({ variant = "line", width, height, count = 1, style }) {
  const dims = variant === "card" ? { height: height || 96, borderRadius: "var(--r-lg)" }
    : variant === "row" ? { height: height || 52, borderRadius: "var(--r-md)" }
    : variant === "circle" ? { width: width || 38, height: width || 38, borderRadius: "50%" }
    : { height: height || 14, borderRadius: 7 };
  return (
    <div aria-busy="true" aria-label="Se încarcă" style={style}>
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} className="pg-skel" style={{ width: width || "100%", marginBottom: i < count - 1 ? 10 : 0, ...dims }}></div>
      ))}
    </div>
  );
}

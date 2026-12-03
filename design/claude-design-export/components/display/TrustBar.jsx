import React from "react";
export function TrustBar({ children, style }) {
  return (
    <div className="pg-trustbar" style={style}>
      <svg width="30" height="30" viewBox="0 0 100 100" fill="none" aria-hidden="true" style={{ flex: "none", color: "var(--gold)" }}>
        <path d="M18 62 C14 46 22 30 38 24 C46 21 50 15 51 10 C55 16 54 21 52 24 C62 22 74 26 80 36 C84 43 84 50 82 55 L70 50 C72 46 70 41 65 39 C69 45 68 50 64 53 L50 46 C53 54 50 60 44 62 L34 56 C36 62 33 67 28 68 L18 62 Z" stroke="currentColor" strokeWidth="4" strokeLinejoin="round" />
      </svg>
      <p>{children}</p>
    </div>
  );
}

import React from "react";
import { BackButton } from "../actions/BackButton";
export function TopBar({ title, onBack, right }) {
  return (
    <div className="pg-topbar">
      {onBack ? <BackButton onClick={onBack} /> : <span style={{ width: 38 }} aria-hidden="true"></span>}
      <h2>{title}</h2>
      {right && <span style={{ marginLeft: "auto" }}>{right}</span>}
    </div>
  );
}

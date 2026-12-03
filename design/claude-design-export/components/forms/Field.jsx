import React from "react";
export function Field({ dot, icon, error, style, inputRef, ...inputProps }) {
  const dotColor = dot === "gold" ? "var(--gold)" : dot === "dim" ? "var(--steel-dim)" : dot;
  return (
    <div style={style}>
      <div className={"pg-field" + (error ? " pg-field--error" : "")}>
        {dot && <span className="pg-dot" style={{ background: dotColor }} aria-hidden="true"></span>}
        {icon}
        <input ref={inputRef} {...inputProps} />
      </div>
      {typeof error === "string" && error && <div className="pg-fielderr" role="alert">{error}</div>}
    </div>
  );
}

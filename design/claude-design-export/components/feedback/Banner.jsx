import React from "react";
const COLORS = { error: "var(--danger)", success: "var(--ok)", warn: "var(--warn)", review: "var(--gold-hi)", info: "var(--steel)" };
export function Banner({ tone = "info", title, children, action, style }) {
  const toneCls = COLORS[tone] && tone !== "info" ? " pg-banner--" + tone : "";
  return (
    <div className={"pg-banner" + toneCls} style={style} role={tone === "error" ? "alert" : "status"}>
      <span aria-hidden="true" style={{ width: 8, height: 8, marginTop: 5, borderRadius: "50%", background: COLORS[tone] || COLORS.info, flex: "none" }}></span>
      <span style={{ minWidth: 0, flex: 1 }}>
        {title && <h5>{title}</h5>}
        {children && <p>{children}</p>}
        {action && <div style={{ marginTop: 10 }}>{action}</div>}
      </span>
    </div>
  );
}

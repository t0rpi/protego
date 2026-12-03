import React from "react";
export function Button({ variant = "primary", size, loading = false, disabled = false, children, ...rest }) {
  const cls = ["pg-btn",
    variant === "ghost" && "pg-btn--ghost",
    variant === "danger" && "pg-btn--danger",
    size === "sm" && "pg-btn--sm",
    loading && "pg-btn--loading"].filter(Boolean).join(" ");
  return (
    <button className={cls} disabled={disabled || loading} {...rest}>
      {loading && <span className="pg-spin" aria-hidden="true"></span>}
      {children}
    </button>
  );
}

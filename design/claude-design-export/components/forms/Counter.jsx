import React from "react";
export function Counter({ value = 1, min = 1, max = 9, onChange, label = "Cantitate" }) {
  return (
    <div className="pg-counter" role="group" aria-label={label}>
      <button type="button" aria-label="Scade" disabled={value <= min} onClick={() => onChange && onChange(value - 1)}>−</button>
      <b aria-live="polite">{value}</b>
      <button type="button" aria-label="Crește" disabled={value >= max} onClick={() => onChange && onChange(value + 1)}>+</button>
    </div>
  );
}

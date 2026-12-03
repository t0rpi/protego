import React from "react";
export function Stepper({ steps = 3, current = 1, label }) {
  return (
    <div className="pg-stepper" role="progressbar" aria-valuemin={1} aria-valuemax={steps} aria-valuenow={current}
      aria-label={label || ("Pasul " + current + " din " + steps)}>
      {Array.from({ length: steps }).map((_, i) => <i key={i} className={i < current ? "on" : ""}></i>)}
    </div>
  );
}

import React from "react";
export function Timeline({ steps = [], style }) {
  return (
    <div style={style}>
      {steps.map((s, i) => (
        <div key={i} className={"pg-tstep pg-tstep--" + (s.state || "todo")}>
          <div className="pg-tdot" aria-hidden="true"></div>
          <div>
            <h5>{s.title}{s.state === "now" && <span className="pg-visually-hidden"> (în curs)</span>}</h5>
            {s.meta && <p>{s.meta}</p>}
          </div>
        </div>
      ))}
    </div>
  );
}

import React from "react";
export function TabBar({ tabs = [], activeIndex = 0, onSelect }) {
  return (
    <nav className="pg-tabbar" aria-label="Navigație principală">
      {tabs.map((t, i) => (
        <button key={i} className={"pg-tab" + (i === activeIndex ? " pg-tab--on" : "")}
          aria-current={i === activeIndex ? "page" : undefined}
          onClick={() => onSelect && onSelect(i)}>
          <span className="pg-tic" aria-hidden="true">{t.icon}</span>
          {t.label}
        </button>
      ))}
    </nav>
  );
}

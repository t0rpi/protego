import React from "react";
export function SOSButton({ size = "md", label = "SOS", sublabel, ...rest }) {
  return (
    <button className={"pg-sos" + (size === "lg" ? " pg-sos--lg" : "")}
      aria-label="SOS — alertează dispeceratul PROTEGO" {...rest}>
      <span style={{ display: "block" }}>{label}</span>
      {sublabel && <span style={{ display: "block", fontSize: 12, fontWeight: 600, letterSpacing: ".5px", opacity: .85, marginTop: 2 }}>{sublabel}</span>}
    </button>
  );
}

import { describe, expect, it } from "vitest";
import {
  isMapFrameAddress,
  readMapFrameEvent,
  readMapFrameOrder,
  writeMapFrameEvent,
  writeMapFrameOrder,
} from "./map-frame";

describe("the order the app sends", () => {
  it("goes round: written by the app, read by the frame", () => {
    const text = writeMapFrameOrder("map", {
      markers: [{ id: "a", kind: "agent", lat: 47, lng: 21 }],
      encodedPolyline: null,
    });
    expect(readMapFrameOrder(text)).toEqual({
      v: 1,
      kind: "map",
      props: { markers: [{ id: "a", kind: "agent", lat: 47, lng: 21 }], encodedPolyline: null },
    });
  });

  it("leaves out what cannot cross: functions and missing values", () => {
    const text = writeMapFrameOrder("pickup", {
      onMoveStart: () => undefined,
      initialCenter: undefined,
      labels: { pin: "Aici" },
    });
    expect(readMapFrameOrder(text)?.props).toEqual({ labels: { pin: "Aici" } });
  });

  it("is refused when it is not one this page understands", () => {
    expect(readMapFrameOrder(null)).toBeNull();
    expect(readMapFrameOrder("")).toBeNull();
    expect(readMapFrameOrder("not json")).toBeNull();
    expect(readMapFrameOrder(JSON.stringify([1, 2]))).toBeNull();
    expect(readMapFrameOrder(JSON.stringify({ v: 2, kind: "map", props: {} }))).toBeNull();
    expect(readMapFrameOrder(JSON.stringify({ v: 1, kind: "street-view", props: {} }))).toBeNull();
    expect(readMapFrameOrder(JSON.stringify({ v: 1, kind: "map", props: [] }))).toBeNull();
    expect(readMapFrameOrder(JSON.stringify({ v: 1, kind: "map" }))).toBeNull();
  });
});

describe("the events the frame reports", () => {
  it("go round: written by the frame, read by the app", () => {
    for (const event of [
      { type: "ready" },
      { type: "available", value: false },
      { type: "markerPress", id: "agent-1" },
      { type: "moveStart" },
      { type: "centerChange", lat: 47.0465, lng: 21.9189 },
      { type: "myLocationPress" },
      { type: "adjustPickupPress" },
    ] as const) {
      expect(readMapFrameEvent(writeMapFrameEvent(event))).toEqual(event);
    }
  });

  it("carry nothing more than they should", () => {
    const text = JSON.stringify({ v: 1, type: "ready", extra: "x", token: "secret" });
    expect(readMapFrameEvent(text)).toEqual({ type: "ready" });
  });

  it("are refused when a field is not what it should be", () => {
    const bad = [
      { v: 1, type: "available", value: "yes" },
      { v: 1, type: "markerPress" },
      { v: 1, type: "markerPress", id: "" },
      { v: 1, type: "markerPress", id: "x".repeat(201) },
      { v: 1, type: "centerChange", lat: "47", lng: 21 },
      { v: 1, type: "centerChange", lat: 91, lng: 21 },
      { v: 1, type: "centerChange", lat: 47, lng: 181 },
      { v: 1, type: "centerChange", lat: null, lng: 21 },
      { v: 1, type: "openUrl", url: "https://example.com" },
      { v: 2, type: "ready" },
      { type: "ready" },
    ];
    for (const event of bad) expect(readMapFrameEvent(JSON.stringify(event))).toBeNull();
    expect(readMapFrameEvent(undefined)).toBeNull();
    expect(readMapFrameEvent("{")).toBeNull();
    expect(readMapFrameEvent("x".repeat(200_001))).toBeNull();
  });
});

describe("isMapFrameAddress", () => {
  const frame = "https://app.protegoapp.ro/map-frame";

  it("lets the frame page itself load", () => {
    expect(isMapFrameAddress(frame, "https://app.protegoapp.ro/map-frame")).toBe(true);
    expect(isMapFrameAddress(frame, "https://app.protegoapp.ro/map-frame?x=1#y")).toBe(true);
  });

  it("stops every other address", () => {
    expect(isMapFrameAddress(frame, "https://app.protegoapp.ro/")).toBe(false);
    expect(isMapFrameAddress(frame, "https://app.protegoapp.ro/profile")).toBe(false);
    expect(isMapFrameAddress(frame, "http://app.protegoapp.ro/map-frame")).toBe(false);
    expect(isMapFrameAddress(frame, "https://www.google.com/intl/en_US/help/terms_maps.html")).toBe(
      false
    );
    expect(isMapFrameAddress(frame, "https://app.protegoapp.ro.evil.example/map-frame")).toBe(
      false
    );
    expect(isMapFrameAddress(frame, "javascript:alert(1)")).toBe(false);
    expect(isMapFrameAddress(frame, "")).toBe(false);
    expect(isMapFrameAddress("not a url", frame)).toBe(false);
  });
});

import { describe, expect, it } from "vitest";
import { agentDistance, metersBetween } from "./distance";

// Piața Unirii, Oradea, and points north of it: one degree of latitude
// is about 111.2 km, so 0.001° is about 111 m.
const CLIENT = { lat: 47.0553, lng: 21.9285 };
const north = (degrees: number) => ({ lat: CLIENT.lat + degrees, lng: CLIENT.lng });

describe("metersBetween", () => {
  it("is zero for the same point and symmetric otherwise", () => {
    expect(metersBetween(CLIENT, CLIENT)).toBe(0);
    expect(metersBetween(CLIENT, north(0.01))).toBeCloseTo(metersBetween(north(0.01), CLIENT), 6);
  });

  it("measures about 111 m for a thousandth of a degree of latitude", () => {
    expect(metersBetween(CLIENT, north(0.001))).toBeGreaterThan(110);
    expect(metersBetween(CLIENT, north(0.001))).toBeLessThan(112.5);
  });
});

describe("agentDistance", () => {
  it("says kilometres to one decimal from one kilometre up", () => {
    expect(agentDistance(north(0.0108), CLIENT)).toEqual({ unit: "km", value: 1.2 });
    expect(agentDistance(north(0.045), CLIENT)).toEqual({ unit: "km", value: 5 });
  });

  it("says metres to the nearest fifty below a kilometre", () => {
    expect(agentDistance(north(0.0027), CLIENT)).toEqual({ unit: "m", value: 300 });
    expect(agentDistance(north(0.0006), CLIENT)).toEqual({ unit: "m", value: 50 });
    expect(agentDistance(north(0.0085), CLIENT)).toEqual({ unit: "m", value: 950 });
  });

  it("never says a round thousand metres", () => {
    expect(agentDistance(north(0.0089), CLIENT)).toEqual({ unit: "km", value: 1 });
  });

  it("says only that the agent is a few steps away when very close", () => {
    expect(agentDistance(north(0.0003), CLIENT)).toEqual({ unit: "steps" });
    expect(agentDistance(CLIENT, CLIENT)).toEqual({ unit: "steps" });
  });
});

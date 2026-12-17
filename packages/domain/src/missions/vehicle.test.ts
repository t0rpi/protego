import { describe, expect, it } from "vitest";
import { fitsInOneVehicle, PROTEGO_VEHICLE_SEATS, vehicleOccupants } from "./vehicle";

describe("the one PROTEGO car of a mission", () => {
  it("has five seats, the agent's included", () => {
    expect(PROTEGO_VEHICLE_SEATS).toBe(5);
  });

  it("counts the people protected and the agents alike", () => {
    expect(vehicleOccupants(4, 1)).toBe(5);
    expect(vehicleOccupants(1, 3)).toBe(4);
  });

  it("takes four people with one agent, the founder's rule", () => {
    expect(fitsInOneVehicle(4, 1)).toBe(true);
    expect(fitsInOneVehicle(1, 1)).toBe(true);
    expect(fitsInOneVehicle(3, 2)).toBe(true);
  });

  it("does not take four people with two agents, or more", () => {
    expect(fitsInOneVehicle(4, 2)).toBe(false);
    expect(fitsInOneVehicle(4, 3)).toBe(false);
    expect(fitsInOneVehicle(3, 3)).toBe(false);
  });
});

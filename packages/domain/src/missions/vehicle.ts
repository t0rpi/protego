/**
 * The PROTEGO vehicle on an Escort or a Dedicated Agent mission: how
 * many people it takes. One car comes with the mission (more cars for
 * a larger group belong to the team missions that are not built yet),
 * and an agent drives it, so the agents take seats too.
 */
export const PROTEGO_VEHICLE_SEATS = 5;

/** Everyone who has to be in the car: the people protected and the agents with them. */
export function vehicleOccupants(partySize: number, agentCount: number): number {
  return Math.max(0, partySize) + Math.max(0, agentCount);
}

/** Whether the people protected and their agents fit in the one car that comes. */
export function fitsInOneVehicle(partySize: number, agentCount: number): boolean {
  return vehicleOccupants(partySize, agentCount) <= PROTEGO_VEHICLE_SEATS;
}

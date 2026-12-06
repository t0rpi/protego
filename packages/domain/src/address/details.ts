/**
 * The part of an address no map knows: which entrance, which staircase,
 * which flat. The client fills it in after the point is confirmed, and
 * the agent reads it as one line next to the address.
 *
 * It is asked for by kind of place, because the questions differ: a
 * house needs nothing more than its number (which the address already
 * has), a block of flats needs block, staircase, floor, flat and
 * intercom, and anything else (a hotel, an office, a venue) needs its
 * name and where inside the agent finds the client.
 */
export type PlaceKind = "house" | "block" | "other";

export interface PlaceDetails {
  /** Null until the client says what kind of place it is. */
  kind: PlaceKind | null;
  block: string;
  stair: string;
  floor: string;
  flat: string;
  intercom: string;
  /** Free text: what the agent should look for, or the name of the place. */
  note: string;
}

export const EMPTY_PLACE_DETAILS: PlaceDetails = {
  kind: null,
  block: "",
  stair: "",
  floor: "",
  flat: "",
  intercom: "",
  note: "",
};

/** What the mission's details column holds (see the missions check constraint). */
export const PLACE_DETAILS_MAX_LENGTH = 200;

/**
 * The one line the agent and the dispatcher read. Written in Romanian
 * on purpose: it is operational text for the people doing the mission,
 * stored on the mission as it will be read, not interface copy.
 *
 * Only what was filled in appears; an untouched form gives an empty
 * string, so the mission stores nothing rather than a bare label.
 */
export function composePlaceDetails(details: PlaceDetails): string {
  const note = details.note.trim();
  let line = "";

  if (details.kind === "house") {
    line = note ? `Casă · ${note}` : "Casă";
  } else if (details.kind === "block") {
    const parts = [
      details.block.trim() ? `bl. ${details.block.trim()}` : "",
      details.stair.trim() ? `sc. ${details.stair.trim()}` : "",
      details.floor.trim() ? `et. ${details.floor.trim()}` : "",
      details.flat.trim() ? `ap. ${details.flat.trim()}` : "",
      details.intercom.trim() ? `interfon ${details.intercom.trim()}` : "",
    ].filter(Boolean);
    const where = parts.length > 0 ? `Bloc: ${parts.join(", ")}` : "Bloc";
    line = note ? `${where} · ${note}` : where;
  } else {
    line = note;
  }

  return line.slice(0, PLACE_DETAILS_MAX_LENGTH);
}

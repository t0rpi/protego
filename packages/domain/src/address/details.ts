import { metersBetween } from "../tracking/distance";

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

/** How each part of a block is written in the line the agent reads. */
const BLOCK_PREFIX = {
  block: "bl. ",
  stair: "sc. ",
  floor: "et. ",
  flat: "ap. ",
  intercom: "interfon ",
} as const;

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

  // The block fields are shown before any kind is chosen (they are what
  // most clients open the form for), so a staircase typed with no kind
  // chosen is a block all the same.
  const parts =
    details.kind === "block" || details.kind === null
      ? [
          details.block.trim() ? `${BLOCK_PREFIX.block}${details.block.trim()}` : "",
          details.stair.trim() ? `${BLOCK_PREFIX.stair}${details.stair.trim()}` : "",
          details.floor.trim() ? `${BLOCK_PREFIX.floor}${details.floor.trim()}` : "",
          details.flat.trim() ? `${BLOCK_PREFIX.flat}${details.flat.trim()}` : "",
          details.intercom.trim() ? `${BLOCK_PREFIX.intercom}${details.intercom.trim()}` : "",
        ].filter(Boolean)
      : [];

  if (details.kind === "house") {
    line = note ? `Casă · ${note}` : "Casă";
  } else if (details.kind === "block" || parts.length > 0) {
    const where = parts.length > 0 ? `Bloc: ${parts.join(", ")}` : "Bloc";
    line = note ? `${where} · ${note}` : where;
  } else {
    line = note;
  }

  return line.slice(0, PLACE_DETAILS_MAX_LENGTH);
}

/** A confirmed address as far as this rule needs it: its text and, when known, its point. */
export interface DetailedPlace {
  address: string;
  point?: { lat: number; lng: number } | null;
}

/**
 * How far a confirmed point may move and still be "the same building":
 * putting the pin on the right entrance must not wipe the staircase the
 * client has just typed.
 */
export const SAME_PLACE_RADIUS_METERS = 60;

/**
 * Whether the block, staircase and flat typed for one confirmed address
 * still belong to the next one.
 *
 * They do when the address reads the same, or when both points are
 * known and close together. Otherwise they are dropped: a flat number
 * carried over to another address would send the agent to a stranger's
 * door.
 */
export function keepsPlaceDetails(previous: DetailedPlace, next: DetailedPlace): boolean {
  if (previous.address.trim() === next.address.trim()) return true;
  if (!previous.point || !next.point) return false;
  return metersBetween(previous.point, next.point) <= SAME_PLACE_RADIUS_METERS;
}

/**
 * The line of an earlier mission, read back into the form: the block,
 * staircase and intercom a client typed once are offered again at the
 * same address, in their own boxes, ready to be corrected.
 *
 * The inverse of composePlaceDetails() for every line it writes. A line
 * it does not recognise (written by a dispatcher, cut at the limit) is
 * kept whole, as the note: nothing a client typed is ever dropped.
 */
export function parsePlaceDetails(line: string): PlaceDetails {
  const text = line.trim();
  if (!text) return EMPTY_PLACE_DETAILS;
  const asNote: PlaceDetails = { ...EMPTY_PLACE_DETAILS, note: text };

  const [head = "", ...rest] = text.split(" · ");
  const note = rest.join(" · ");
  if (head === "Casă") return { ...EMPTY_PLACE_DETAILS, kind: "house", note };
  if (head !== "Bloc" && !head.startsWith("Bloc: ")) return asNote;

  const details: PlaceDetails = { ...EMPTY_PLACE_DETAILS, kind: "block", note };
  if (head === "Bloc") return details;
  const fields = Object.keys(BLOCK_PREFIX) as (keyof typeof BLOCK_PREFIX)[];
  let next = 0;
  for (const part of head.slice("Bloc: ".length).split(", ")) {
    // In the order they are written, each at most once.
    const index = fields.findIndex((field, at) => at >= next && part.startsWith(BLOCK_PREFIX[field]));
    if (index < 0) return asNote;
    const field = fields[index]!;
    const value = part.slice(BLOCK_PREFIX[field].length);
    if (!value.trim()) return asNote;
    details[field] = value;
    next = index + 1;
  }
  return composePlaceDetails(details) === text ? details : asNote;
}

/** An earlier mission of the same client, as far as remembering goes. */
export interface EarlierPlace extends DetailedPlace {
  /** The details line that mission stored for this place. */
  details: string | null;
}

/**
 * What the client said last time about this very place, or null. The
 * list is the client's own earlier missions, newest first; "this very
 * place" is the rule above (the same address, or a point within a few
 * metres), so a flat number never follows the client to another
 * building.
 */
export function rememberedPlaceDetails(place: DetailedPlace, earlier: readonly EarlierPlace[]): string | null {
  for (const one of earlier) {
    const line = one.details?.trim();
    if (line && keepsPlaceDetails(one, place)) return line;
  }
  return null;
}

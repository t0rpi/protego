import { MINIMUM_VERIFICATION_LEVEL_TO_CONFIRM_MISSION } from "./rules";

/**
 * Where a client stands with the identity check (the photo of the
 * identity card and the photo of their face, looked at by a person in
 * the dispatch office; identity_verifications on the server).
 *
 *  - `verified`: the office approved it. Nothing more is asked, ever.
 *  - `pending`:  the photos were sent and nobody has decided yet.
 *  - `rejected`: the office refused the last photos; they are taken again.
 *  - `none`:     nothing was sent.
 */
export type IdentityState = "verified" | "pending" | "rejected" | "none";

/** The client's newest request, as the server keeps it. Null: none was ever sent. */
export interface LatestIdentityRequest {
  status: string;
}

/**
 * The account's level decides first: an approved account stays approved
 * whatever the list of requests says. Below that, only the newest
 * request counts. An "approved" request on an account that is not at
 * the level (it should not exist) is read as nothing sent, so the
 * client is asked again instead of being left with no way forward.
 */
export function identityState(
  verificationLevel: number | null | undefined,
  latest: LatestIdentityRequest | null | undefined
): IdentityState {
  if ((verificationLevel ?? 1) >= MINIMUM_VERIFICATION_LEVEL_TO_CONFIRM_MISSION) return "verified";
  if (latest?.status === "pending") return "pending";
  if (latest?.status === "rejected") return "rejected";
  return "none";
}

/**
 * Whether a booking may be sent.
 *
 * A booking that holds money is confirmed by the server the moment the
 * hold succeeds, and the server confirms only for an approved identity:
 * sent earlier, the money would be held for a mission that cannot
 * start. So it waits for the approval.
 *
 * A booking with a known threat holds nothing and goes to a dispatcher,
 * who calls the client before anything is confirmed. There the photos
 * only have to be sent: the dispatcher looks at them during that same
 * call, and a person who is in danger is not kept at the door.
 */
export function mayCompleteBooking(state: IdentityState, goesToDispatcherFirst: boolean): boolean {
  if (state === "verified") return true;
  return state === "pending" && goesToDispatcherFirst;
}

const EXTENSION_BY_TYPE: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/jpg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/heic": "heic",
  "image/heif": "heif",
};

/**
 * The ending of a photo's file name, from what kind of image it is.
 * Never from the photo's address: in a browser that address is the
 * whole picture written out as text, or a `blob:` link, and neither
 * ends in a file ending. An unknown kind is called `jpg`, which is what
 * a phone's camera gives.
 */
export function photoFileExtension(mimeType: string | null | undefined): string {
  const kind = (mimeType ?? "").split(";")[0]?.trim().toLowerCase() ?? "";
  return EXTENSION_BY_TYPE[kind] ?? "jpg";
}

/**
 * Where a photo of the identity check is kept: the client's own folder
 * (the server lets a client write only there), what the photo is of,
 * and a time so a second try does not replace the first.
 */
export function identityPhotoPath(
  userId: string,
  slot: "idCard" | "selfie",
  mimeType: string | null | undefined,
  now: number
): string {
  return `${userId}/${slot === "idCard" ? "id-card" : "selfie"}-${now}.${photoFileExtension(mimeType)}`;
}

/** The reasons a dispatcher picks from when refusing the photos. The client reads the words. */
export const IDENTITY_REFUSAL_REASONS = [
  "Fotografia actului nu se vede clar.",
  "Actul nu e întreg în fotografie.",
  "Fața ta nu se vede clar în fotografie.",
  "Fotografia ta nu seamănă cu cea din act.",
  "Actul de identitate este expirat.",
] as const;

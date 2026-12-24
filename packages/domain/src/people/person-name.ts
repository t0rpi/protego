/**
 * A person's name as the server keeps it (profiles.full_name): no spaces
 * around it, one space between words, 2 to 80 characters. The server
 * checks the same on every change (enforce_profile_name_rules); this is
 * so that a screen can say what is wrong before it sends anything.
 */
export const PERSON_NAME_MIN = 2;
export const PERSON_NAME_MAX = 80;

/** What was typed, as the server will keep it; null when it is not a name. */
export function normalizePersonName(typed: string): string | null {
  const clean = typed.replace(/\s+/g, " ").trim();
  if (clean.length < PERSON_NAME_MIN || clean.length > PERSON_NAME_MAX) return null;
  // A name has letters; "12" or "--" is something else typed in the box.
  if (!/\p{L}/u.test(clean)) return null;
  return clean;
}

/**
 * Whether the name reads as a first name and a family name: two words
 * at least. Asked of an agent's name, which is copied from the
 * certificate; a client may write the one name they go by.
 */
export function hasFirstAndFamilyName(name: string): boolean {
  return name.trim().split(/\s+/).filter((word) => /\p{L}/u.test(word)).length >= 2;
}

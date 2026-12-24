/**
 * The number the company calls an agent on during missions
 * (agents.work_phone), as a dispatcher types it in the console.
 *
 * The server keeps one form only, the international one ("+40712345678"),
 * so that the number can be dialled from the console's own link. A
 * dispatcher types it as it is said: "0712 345 678", "0712.345.678",
 * "+40 712 345 678", "0040712345678". All of these are one number.
 */
const INTERNATIONAL = /^\+[1-9][0-9]{7,14}$/;

/** What the dispatcher typed, as the server keeps it; null when it is not a phone number. */
export function normalizeWorkPhone(typed: string, countryPrefix: string = "+40"): string | null {
  const compact = typed.replace(/[\s.\-()/]/g, "");
  if (compact === "") return null;
  let candidate: string;
  if (compact.startsWith("+")) candidate = compact;
  else if (compact.startsWith("00")) candidate = `+${compact.slice(2)}`;
  else if (compact.startsWith("0")) candidate = `${countryPrefix}${compact.slice(1)}`;
  else return null;
  if (!INTERNATIONAL.test(candidate)) return null;
  // A Romanian number has nine digits after the prefix: "0712 345" is a
  // number someone stopped typing, not a short one.
  if (candidate.startsWith("+40") && !/^\+40\d{9}$/.test(candidate)) return null;
  return candidate;
}

/** The link that dials the number, or null when the stored value is not one. */
export function workPhoneCallUrl(phone: string | null | undefined): string | null {
  return typeof phone === "string" && INTERNATIONAL.test(phone) ? `tel:${phone}` : null;
}

/** The number as it is read aloud in Romania: "+40 712 345 678"; other numbers as stored. */
export function formatWorkPhone(phone: string | null | undefined): string | null {
  if (typeof phone !== "string" || !INTERNATIONAL.test(phone)) return null;
  const romanian = /^\+40(\d{3})(\d{3})(\d{3})$/.exec(phone);
  return romanian ? `+40 ${romanian[1]} ${romanian[2]} ${romanian[3]}` : phone;
}

/**
 * The agent's professional certificate ("atestat"), as the company
 * records it once a dispatcher or admin has checked the original:
 * a series and a number, the same two things written on the agent's
 * identification badge. Mirrors
 * supabase/migrations/20261211100001_agent_certificate.sql, which is
 * the one that enforces all of this.
 */

/** Longest series and number the record accepts. */
export const CERTIFICATE_SERIES_MAX = 20;
export const CERTIFICATE_NUMBER_MAX = 30;

export interface VerifiedCertificate {
  series: string;
  number: string;
}

function part(value: string | null | undefined): string {
  return typeof value === "string" ? value.trim() : "";
}

/**
 * The certificate to show: both the series and the number, or nothing.
 * Half a certificate is never shown.
 */
export function verifiedCertificate(
  series: string | null | undefined,
  number: string | null | undefined
): VerifiedCertificate | null {
  const cleanSeries = part(series);
  const cleanNumber = part(number);
  return cleanSeries !== "" && cleanNumber !== "" ? { series: cleanSeries, number: cleanNumber } : null;
}

export type CertificateEntryProblem = "series_missing" | "number_missing" | "series_too_long" | "number_too_long";

/**
 * What is wrong with a series and number typed by the dispatcher, or
 * null when they can be recorded. The first problem found is the one
 * reported, in the order the fields are read.
 */
export function certificateEntryProblem(series: string, number: string): CertificateEntryProblem | null {
  const cleanSeries = part(series);
  const cleanNumber = part(number);
  if (cleanSeries === "") return "series_missing";
  if (cleanSeries.length > CERTIFICATE_SERIES_MAX) return "series_too_long";
  if (cleanNumber === "") return "number_missing";
  if (cleanNumber.length > CERTIFICATE_NUMBER_MAX) return "number_too_long";
  return null;
}

/**
 * True when a refusal from the server says the agent's certificate is
 * not verified (create_mission_offer, accept_mission_offer and
 * start_mission_protection raise it as PT004).
 */
export function isCertificateRefusal(error: { code?: string | null; message?: string | null } | null | undefined): boolean {
  if (!error) return false;
  return error.code === "PT004" || (error.message ?? "").includes("no_verified_certificate");
}

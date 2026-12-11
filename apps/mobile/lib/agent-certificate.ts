import { verifiedCertificate, type VerifiedCertificate } from "@protego/domain";
import { supabase } from "./supabase";

/**
 * The signed-in agent's own professional certificate, as the company
 * recorded it. An agent without a verified one receives no offers and
 * cannot start protection, so the agent app says which of the two it
 * is instead of leaving the agent to wonder why nothing arrives.
 *
 *  - `verified`: on record, with its series and number;
 *  - `missing`: nothing verified yet, or the verification was withdrawn;
 *  - `unknown`: the read failed. Nothing is claimed either way.
 */
export type OwnCertificate =
  | { state: "verified"; certificate: VerifiedCertificate }
  | { state: "missing" }
  | { state: "unknown" };

/**
 * Read on its own, apart from the rest of the agent's record, so that a
 * failure here leaves the rest of the screen as it was.
 */
export async function fetchOwnCertificate(agentId: string): Promise<OwnCertificate> {
  try {
    const { data, error } = await supabase
      .from("agents")
      .select("certificate_series, certificate_number, certificate_verified_at")
      .eq("id", agentId)
      .maybeSingle();
    if (error || !data) return { state: "unknown" };
    const certificate = data.certificate_verified_at
      ? verifiedCertificate(data.certificate_series, data.certificate_number)
      : null;
    return certificate ? { state: "verified", certificate } : { state: "missing" };
  } catch {
    return { state: "unknown" };
  }
}

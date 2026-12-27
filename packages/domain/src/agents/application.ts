/**
 * A person's request to work as an agent (apply_as_agent() and
 * review_agent_application() on the server, 20261228080001).
 */

/** Where the signed-in person stands. */
export type AgentApplicationState = "agent" | "none" | "waiting" | "declined";

/** The person's own row in `agents`, as much of it as the app reads. Null: there is none. */
export interface OwnAgentRow {
  status: string;
  applied_at: string | null;
  declined_at: string | null;
}

/**
 * The account's role decides first: an agent is an agent. Below that,
 * a row in review is a request that waits, or one that was declined.
 * Any other row on an ordinary account (it should not exist) is read as
 * waiting: the office has it, and the person is not asked to send
 * another.
 */
export function agentApplicationState(
  role: string | null | undefined,
  row: OwnAgentRow | null | undefined
): AgentApplicationState {
  if (role === "agent") return "agent";
  if (!row) return "none";
  if (row.status === "in_review" && row.declined_at) return "declined";
  return "waiting";
}

/** Why the server did not take a request, as the app says it. Unknown reasons are "try again". */
export function agentApplicationProblemKey(detail: string | null | undefined): string {
  switch (detail) {
    case "no_name":
      return "agentApply.problemNoName";
    case "bad_phone":
      return "agentApply.problemPhone";
    case "note_too_long":
      return "agentApply.problemNote";
    case "already_applied":
      return "agentApply.problemAlready";
    case "not_client":
      return "agentApply.problemNotClient";
    default:
      return "agentApply.problemRetry";
  }
}

/** What an approval still needs, for the console: empty means the admin may approve. */
export function agentApprovalMissing(request: {
  hasName: boolean;
  certificateVerified: boolean;
  hasPhone: boolean;
}): ("name" | "certificate" | "phone")[] {
  const missing: ("name" | "certificate" | "phone")[] = [];
  if (!request.hasName) missing.push("name");
  if (!request.certificateVerified) missing.push("certificate");
  if (!request.hasPhone) missing.push("phone");
  return missing;
}

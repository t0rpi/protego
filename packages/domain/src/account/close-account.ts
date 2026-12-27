/**
 * Why an account could not be closed, as the server says it
 * (supabase/functions/close-account, close_client_account()).
 *
 *  - the four refusals mean "not yet" or "not from here" and each has
 *    its own words in the app;
 *  - anything else (no network, a step that failed half-way) is
 *    "retry": the closing can be asked again and picks up where it
 *    stopped.
 */
export type CloseAccountProblem =
  "open_mission" | "pending_payment" | "open_alert" | "not_client" | "retry";

const REFUSALS: readonly CloseAccountProblem[] = [
  "open_mission",
  "pending_payment",
  "open_alert",
  "not_client",
];

/** What the server answered, read into one of the five. */
export function closeAccountProblem(answer: unknown): CloseAccountProblem {
  const said =
    typeof answer === "object" && answer !== null && "error" in answer
      ? (answer as { error?: unknown }).error
      : null;
  return typeof said === "string" && (REFUSALS as readonly string[]).includes(said)
    ? (said as CloseAccountProblem)
    : "retry";
}

/** The text key the app shows for each. */
export function closeAccountProblemKey(problem: CloseAccountProblem): string {
  switch (problem) {
    case "open_mission":
      return "profile.closeOpenMission";
    case "pending_payment":
      return "profile.closePendingPayment";
    case "open_alert":
      return "profile.closeOpenAlert";
    case "not_client":
      return "profile.closeNotClient";
    case "retry":
      return "profile.closeRetry";
  }
}

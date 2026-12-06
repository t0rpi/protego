// A dispatcher closes a mission that cannot go on (the client does not
// show up, the agent cannot get there, a phone died mid-mission).
//
// Two halves, in this order:
//   1. dispatcher_close_mission() with the caller's own JWT, so its
//      checks apply as written: dispatcher or admin, a reason, a status
//      the mission can be closed from. It closes the mission for the
//      cause given ("company": ours, the client pays nothing; "client":
//      the client gave up or did not show up before protection started,
//      the late-cancellation fee applies), withdraws a pending offer,
//      writes the agent's pay if any, what the client owes
//      (missions.close_fee) and the reason to the audit log.
//   2. The card. What the client owes is charged from the mission's own
//      hold, which releases the rest of it; every other hold is released.
//      With nothing owed, everything is released.
//
// The amount is never worked out here: it is read back from the mission.
//
// Safe to call again: if the mission is already closed, the first half
// is skipped and only holds that are still there are acted on. A hold
// that could not be released is reported and expires on its own; a fee
// that could not be charged keeps the mission in the console's
// "awaiting a charge" count.
import {
  corsHeaders,
  getCallerUserId,
  getStripeClient,
  getSupabaseAdminClient,
  getUserScopedClient,
  jsonResponse,
} from "../_shared/clients.ts";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    const userId = await getCallerUserId(req);
    const { mission_id, reason, cause } = await req.json();
    if (!mission_id) {
      return jsonResponse({ error: "mission_id is required" }, 400);
    }
    const closeCause = cause ?? "company";
    if (!["company", "client"].includes(closeCause)) {
      return jsonResponse({ error: "cause must be company or client" }, 400);
    }

    const supabase = getSupabaseAdminClient();

    const { data: caller } = await supabase.from("profiles").select("role").eq("id", userId).single();
    if (!caller || !["dispatcher", "admin"].includes(caller.role)) {
      return jsonResponse({ error: "only a dispatcher or admin can close a mission" }, 403);
    }

    const { data: mission, error: missionError } = await supabase
      .from("missions")
      .select("id, status")
      .eq("id", mission_id)
      .single();
    if (missionError || !mission) {
      return jsonResponse({ error: "mission not found" }, 404);
    }

    let closed: unknown = null;
    if (mission.status !== "cancelled_dispatcher") {
      const userScoped = getUserScopedClient(req);
      const { data, error: closeError } = await userScoped.rpc("dispatcher_close_mission", {
        p_mission_id: mission_id,
        p_reason: reason ?? "",
        p_cause: closeCause,
      });
      if (closeError) {
        return jsonResponse({ error: closeError.message }, 400);
      }
      closed = data;
    }

    // What the client owes for this closure, as the database wrote it.
    const { data: closedMission, error: feeError } = await supabase
      .from("missions")
      .select("close_fee")
      .eq("id", mission_id)
      .single();
    if (feeError || !closedMission) {
      return jsonResponse({ ok: false, closed, error: "could not read what the client owes" }, 500);
    }
    const fee = Number(closedMission.close_fee ?? 0);

    // The mission's own authorisation, paid extensions, a paid next leg.
    const { data: holds, error: holdsError } = await supabase.rpc("mission_payment_holds", {
      p_mission_id: mission_id,
    });
    if (holdsError) {
      return jsonResponse({ ok: false, closed, error: `could not read the card holds: ${holdsError.message}` }, 500);
    }

    const stripe = getStripeClient();
    const released: string[] = [];
    const failures: string[] = [];
    let charged = 0;
    let feeHoldSeen = false;

    for (const hold of (holds ?? []) as { kind: string; stripe_payment_intent_id: string; amount: number }[]) {
      try {
        if (fee > 0 && hold.kind === "mission" && !feeHoldSeen) {
          // Charging part of a hold releases the rest of it.
          feeHoldSeen = true;
          const amount = Math.min(fee, Number(hold.amount));
          await stripe.paymentIntents.capture(hold.stripe_payment_intent_id, {
            amount_to_capture: Math.round(amount * 100),
          });
          charged = amount;
        } else {
          await stripe.paymentIntents.cancel(hold.stripe_payment_intent_id);
          released.push(hold.kind);
        }
      } catch (holdError) {
        failures.push(holdError instanceof Error ? holdError.message : `${hold.kind} hold failed`);
      }
    }

    if (failures.length > 0) {
      return jsonResponse({ ok: false, closed, fee, charged, released, failures }, 502);
    }

    return jsonResponse({ ok: true, closed, fee, charged, released });
  } catch (error) {
    return jsonResponse({ error: error instanceof Error ? error.message : "unknown error" }, 500);
  }
});

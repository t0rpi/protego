// A dispatcher closes a mission that cannot go on (the client does not
// show up, the agent cannot get there, a phone died mid-mission).
//
// Two halves, in this order:
//   1. dispatcher_close_mission() with the caller's own JWT, so its
//      checks apply as written: dispatcher or admin, a reason, a status
//      the mission can be closed from. It closes the mission, withdraws
//      a pending offer, pays an agent whose protection had started for
//      the time worked, and writes the reason to the audit log.
//   2. Every card hold of the mission is released. The client is charged
//      nothing for a mission closed this way.
//
// Safe to call again: if the mission is already closed, the first half
// is skipped and only holds that are still there are released. A hold
// that could not be released is reported and expires on its own.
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
    const { mission_id, reason } = await req.json();
    if (!mission_id) {
      return jsonResponse({ error: "mission_id is required" }, 400);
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
      });
      if (closeError) {
        return jsonResponse({ error: closeError.message }, 400);
      }
      closed = data;
    }

    // Everything still held for this mission goes back to the client:
    // the mission's own authorisation, paid extensions, a paid next leg.
    const { data: holds, error: holdsError } = await supabase.rpc("mission_payment_holds", {
      p_mission_id: mission_id,
    });
    if (holdsError) {
      return jsonResponse({ ok: false, closed, error: `could not read the card holds: ${holdsError.message}` }, 500);
    }

    const stripe = getStripeClient();
    const released: string[] = [];
    const failures: string[] = [];

    for (const hold of (holds ?? []) as { kind: string; stripe_payment_intent_id: string }[]) {
      try {
        await stripe.paymentIntents.cancel(hold.stripe_payment_intent_id);
        released.push(hold.kind);
      } catch (releaseError) {
        failures.push(releaseError instanceof Error ? releaseError.message : `${hold.kind} release failed`);
      }
    }

    if (failures.length > 0) {
      return jsonResponse({ ok: false, closed, released, failures }, 502);
    }

    return jsonResponse({ ok: true, closed, released });
  } catch (error) {
    return jsonResponse({ error: error instanceof Error ? error.message : "unknown error" }, 500);
  }
});

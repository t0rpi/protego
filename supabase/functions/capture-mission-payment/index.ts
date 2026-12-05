// Capture (audit §4.2) — called by the agent's app right after
// complete_mission() succeeds, or by the dispatcher console when a
// dispatcher ends a mission in the agent's place. Never trusts a client-supplied amount:
// asks the database what to charge on each card hold of the mission
// (mission_capture_plan) and tells Stripe to capture exactly that.
import { corsHeaders, getCallerUserId, getStripeClient, getSupabaseAdminClient, jsonResponse } from "../_shared/clients.ts";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    const userId = await getCallerUserId(req);
    const { mission_id } = await req.json();
    if (!mission_id) {
      return jsonResponse({ error: "mission_id is required" }, 400);
    }

    const supabase = getSupabaseAdminClient();

    const { data: mission, error: missionError } = await supabase
      .from("missions")
      .select("id, status")
      .eq("id", mission_id)
      .single();
    if (missionError || !mission) {
      return jsonResponse({ error: "mission not found" }, 404);
    }
    if (mission.status !== "done") {
      return jsonResponse({ error: "mission must be done (call complete_mission() first)" }, 409);
    }

    const { data: agentOffer } = await supabase
      .from("mission_offers")
      .select("agent_id")
      .eq("mission_id", mission_id)
      .eq("status", "accepted")
      .maybeSingle();
    // The assigned agent, right after ending the mission. A dispatcher or
    // an admin may trigger it too: they can end a mission in the agent's
    // place (complete_mission(), migration 20261205140001) and can retry
    // a charge that failed. What is charged does not depend on who asks:
    // it is the plan read below.
    let allowed = Boolean(agentOffer && agentOffer.agent_id === userId);
    if (!allowed) {
      const { data: caller } = await supabase.from("profiles").select("role").eq("id", userId).single();
      allowed = Boolean(caller && ["dispatcher", "admin"].includes(caller.role));
    }
    if (!allowed) {
      return jsonResponse({ error: "only the assigned agent or a dispatcher can trigger capture" }, 403);
    }

    // What to charge, and on which card hold, is decided in the database
    // (mission_capture_plan, migrations 20261205120001 and
    // 20261205130001), where the tests can reach it: the mission's own
    // authorisation for the amount complete_mission() settled on, each
    // paid extension for what was used of it, each paid next leg for its
    // own amount. This function only carries the plan out. It used to look for "the" authorisation of the mission by row
    // type; with a paid extension recorded as a second one it found two
    // and charged nothing, and it never charged a next leg at all (B14).
    const { data: plan, error: planError } = await supabase.rpc("mission_capture_plan", {
      p_mission_id: mission_id,
    });
    if (planError) {
      return jsonResponse({ error: `could not read the capture plan: ${planError.message}` }, 500);
    }

    const stripe = getStripeClient();
    const results: Record<string, unknown> = {};
    const failures: string[] = [];

    for (const item of (plan ?? []) as { kind: string; stripe_payment_intent_id: string; amount: number }[]) {
      const amount = Number(item.amount);

      // Nothing of this hold was used: an extension the client paid for
      // and the mission never reached (B15). The plan lists it with 0 so
      // that the money is given back now instead of staying blocked
      // until the hold expires on its own. Releasing is not a charge, so
      // a release that fails is reported but not recorded as a failed
      // payment; the hold stays in the plan with 0 and is released at
      // the next call.
      if (!(amount > 0)) {
        try {
          const released = await stripe.paymentIntents.cancel(item.stripe_payment_intent_id);
          results[`${item.kind}_${item.stripe_payment_intent_id}`] = {
            id: released.id,
            status: released.status,
            amount: 0,
            released: true,
          };
        } catch (releaseError) {
          failures.push(releaseError instanceof Error ? releaseError.message : `${item.kind} release failed`);
        }
        continue;
      }

      try {
        const captured = await stripe.paymentIntents.capture(item.stripe_payment_intent_id, {
          amount_to_capture: Math.round(amount * 100),
        });
        results[`${item.kind}_${item.stripe_payment_intent_id}`] = { id: captured.id, status: captured.status, amount };
      } catch (captureError) {
        // A failed charge is recorded as a failed capture of that hold.
        // The hold's own row is left as it is, so the hold is still in
        // the plan and the charge can be tried again.
        await supabase.rpc("record_payment_event", {
          p_mission_id: mission_id,
          p_type: "capture",
          p_stripe_payment_intent_id: item.stripe_payment_intent_id,
          p_amount: amount,
          p_status: "failed",
        });
        failures.push(captureError instanceof Error ? captureError.message : `${item.kind} capture failed`);
      }
    }

    if (failures.length > 0) {
      return jsonResponse({ ok: false, results, failures }, 502);
    }

    return jsonResponse({ ok: true, results });
  } catch (error) {
    return jsonResponse({ error: error instanceof Error ? error.message : "unknown error" }, 500);
  }
});

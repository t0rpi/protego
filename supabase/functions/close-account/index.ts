// Closes the account of the client who calls it (their own sign-in, and
// nobody else's): Profile -> "Șterge contul" in the app.
//
// The database half is close_client_account()
// (20261227200001_close_client_account.sql): it refuses while a mission,
// held money or an alert is still open, erases what served only the
// person and marks the account closed. This function is the half that
// needs the service key:
//   1. the identity photos are removed from storage;
//   2. the card kept at the payment provider is removed with its customer;
//   3. the sign-in is deleted "softly": the row stays (missions and
//      payments still point to it) but the phone number and the e-mail
//      are scrambled for good, so nobody can sign in with them, and the
//      same number can open a new account later.
//
// Every step can be run again. If one fails, the answer is "retry" and
// the app says so; a second call picks up where the first one stopped
// (the database half answers "already closed" and changes nothing).
import {
  corsHeaders,
  getCallerUserId,
  getStripeClient,
  getSupabaseAdminClient,
  jsonResponse,
} from "../_shared/clients.ts";

/** The reasons the database gives for not closing an account yet. The app has words for each. */
const REFUSALS = new Set(["not_client", "open_mission", "pending_payment", "open_alert"]);

const PHOTO_BUCKET = "identity-documents";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  let userId: string;
  try {
    userId = await getCallerUserId(req);
  } catch {
    return jsonResponse({ error: "not_signed_in" }, 401);
  }

  try {
    const admin = getSupabaseAdminClient();

    const { data: closed, error: closeError } = await admin.rpc("close_client_account", { p_user_id: userId });
    if (closeError) {
      const reason = closeError.details ?? "";
      return REFUSALS.has(reason) ? jsonResponse({ error: reason }, 409) : jsonResponse({ error: "retry" }, 500);
    }

    // 1. The identity photos: everything in the person's own folder.
    const { data: photos, error: listError } = await admin.storage.from(PHOTO_BUCKET).list(userId, { limit: 1000 });
    if (listError) return jsonResponse({ error: "retry" }, 500);
    if (photos && photos.length > 0) {
      const { error: removeError } = await admin.storage
        .from(PHOTO_BUCKET)
        .remove(photos.map((photo) => `${userId}/${photo.name}`));
      if (removeError) return jsonResponse({ error: "retry" }, 500);
    }

    // 2. The saved card, with the customer it belongs to. A customer
    //    the provider no longer knows is as good as removed.
    const customerId = (closed as { stripe_customer_id?: string | null } | null)?.stripe_customer_id ?? null;
    if (customerId) {
      try {
        await getStripeClient().customers.del(customerId);
      } catch (error) {
        const code = (error as { code?: string } | null)?.code;
        if (code !== "resource_missing") return jsonResponse({ error: "retry" }, 500);
      }
      const { error: forgetError } = await admin.from("profiles").update({ stripe_customer_id: null }).eq("id", userId);
      if (forgetError) return jsonResponse({ error: "retry" }, 500);
    }

    // 3. The sign-in, last: until here the person can still call again.
    const { error: authError } = await admin.auth.admin.deleteUser(userId, true);
    if (authError) return jsonResponse({ error: "retry" }, 500);

    return jsonResponse({ closed: true });
  } catch {
    return jsonResponse({ error: "retry" }, 500);
  }
});

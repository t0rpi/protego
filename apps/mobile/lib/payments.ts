import { supabase } from "./supabase";

/**
 * Thin wrappers around the Stripe Edge Functions
 * (supabase/functions/*) — never talks to Stripe directly from the
 * client beyond confirming a PaymentSheet/SetupIntent with the
 * client_secret these return. No secret key ever reaches this app.
 */

export async function authorizeMissionPayment(missionId: string): Promise<{ client_secret: string }> {
  const { data, error } = await supabase.functions.invoke("authorize-mission-payment", {
    body: { mission_id: missionId },
  });
  if (error) throw error;
  return data;
}

export async function createSetupIntent(): Promise<{ client_secret: string }> {
  const { data, error } = await supabase.functions.invoke("create-setup-intent", { body: {} });
  if (error) throw error;
  return data;
}

export async function cancelMissionPayment(
  missionId: string
): Promise<{ ok: true; fee: number; stripe_action: string }> {
  const { data, error } = await supabase.functions.invoke("cancel-mission-payment", {
    body: { mission_id: missionId },
  });
  if (error) throw error;
  return data;
}

export async function createOveragePayment(
  missionId: string,
  additionalHours: number
): Promise<{ client_secret: string; total: number }> {
  const { data, error } = await supabase.functions.invoke("create-overage-payment", {
    body: { mission_id: missionId, additional_hours: additionalHours },
  });
  if (error) throw error;
  return data;
}

/**
 * What an extension costs, read before the client taps the button (the
 * button and the card form used to show no price at all). Reads only:
 * the server creates nothing. Null when the price cannot be had (the
 * mission is no longer active, or the network failed); the button then
 * shows no price and the card form still shows the amount.
 */
export async function previewOveragePrice(missionId: string, additionalHours: number): Promise<number | null> {
  const { data, error } = await supabase.rpc("preview_mission_overage", {
    p_mission_id: missionId,
    p_additional_hours: additionalHours,
  });
  if (error || !data) return null;
  const total = Number((data as { total?: unknown }).total);
  return Number.isFinite(total) && total > 0 ? total : null;
}

export async function createSegmentPayment(
  missionId: string,
  newDestinationAddress: string,
  newDestinationKm: number,
  consumedWaitMinutes: number
): Promise<{ client_secret: string; total: number; segment_number: number }> {
  const { data, error } = await supabase.functions.invoke("create-segment-payment", {
    body: {
      mission_id: missionId,
      new_destination_address: newDestinationAddress,
      new_destination_km: newDestinationKm,
      consumed_wait_minutes: consumedWaitMinutes,
    },
  });
  if (error) throw error;
  return data;
}

export async function captureMissionPayment(missionId: string): Promise<{ ok: true; results: unknown }> {
  const { data, error } = await supabase.functions.invoke("capture-mission-payment", {
    body: { mission_id: missionId },
  });
  if (error) throw error;
  return data;
}

import { parseExtensionOffer, type ExtensionOffer } from "@protego/domain";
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
 * The extension on offer on an active mission: the step one tap adds,
 * its price, and the time bought so far. All three are the server's
 * (mission_extension_offer()): the step is not the same at every point
 * of a mission (price audit P14), so nothing here is worked out by the
 * app. Reads only: the server creates nothing. Null when the offer
 * cannot be had (the mission is no longer active, or the network
 * failed); the screen then keeps the offer it had, or shows none.
 */
export async function readExtensionOffer(missionId: string): Promise<ExtensionOffer | null> {
  const { data, error } = await supabase.rpc("mission_extension_offer", { p_mission_id: missionId });
  if (error) return null;
  return parseExtensionOffer(data);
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

/**
 * What the client bought on top of the mission, as the agent reads it.
 * The three fields come from agent_mission_briefs (migration
 * 20261204150001); before it the brief did not carry them at all, and an
 * agent could arrive without knowing the client had paid to be waited
 * for or accompanied inside.
 */
type Translate = (key: string, options?: Record<string, unknown>) => string;

export interface BookedAddons {
  wait_at_destination_minutes: number | null;
  accompany_inside_minutes: number | null;
  route_stop_requested: boolean | null;
  /** Absent on briefs read before migration 20261206110001. */
  round_trip_requested?: boolean | null;
  /**
   * The way back that ends at another address than the pickup place
   * (migration 20261223120001): its length is on the offer, the address
   * only on an accepted mission.
   */
  return_address?: string | null;
  return_distance_km?: number | null;
}

export function describeAddons(addons: BookedAddons, t: Translate): string[] {
  const lines: string[] = [];
  if (addons.round_trip_requested) {
    const backKm = Number(addons.return_distance_km ?? 0);
    lines.push(
      addons.return_address
        ? t("agentApp.addonRoundTripElsewhere", { address: addons.return_address })
        : backKm > 0
          ? t("agentApp.addonRoundTripElsewhereOffer", { km: Math.max(1, Math.round(backKm)) })
          : t("agentApp.addonRoundTrip")
    );
  }
  if (addons.route_stop_requested) lines.push(t("agentApp.addonStop"));
  if (addons.wait_at_destination_minutes && addons.wait_at_destination_minutes > 0) {
    lines.push(t("agentApp.addonWait", { minutes: addons.wait_at_destination_minutes }));
  }
  if (addons.accompany_inside_minutes && addons.accompany_inside_minutes > 0) {
    lines.push(t("agentApp.addonAccompany", { minutes: addons.accompany_inside_minutes }));
  }
  return lines;
}

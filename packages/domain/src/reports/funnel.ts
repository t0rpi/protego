/**
 * Offers shown and offers paid, summed over a period: the measure of
 * whether a price is one people pay (founder, 2026-12-04). The rows
 * come from the booking_funnel view, one per day, service, city, tariff
 * and offered price; this adds them up per service, tariff and price.
 */
export interface FunnelRow {
  service_key: string | null;
  is_night: boolean | null;
  offer_total: number | null;
  offers: number | null;
  paid: number | null;
  in_review: number | null;
  not_paid: number | null;
}

export interface FunnelLine {
  serviceKey: string;
  isNight: boolean;
  offerTotal: number;
  offers: number;
  paid: number;
  /** Not paid yet because a dispatcher has not decided (high-risk missions). */
  inReview: number;
  /** The client saw the price and did not pay. */
  notPaid: number;
  /**
   * Paid out of the offers that are settled one way or the other
   * (paid + not paid), from 0 to 1. Null when nothing is settled yet.
   */
  paidShare: number | null;
}

export interface FunnelSummary {
  lines: FunnelLine[];
  totals: Omit<FunnelLine, "serviceKey" | "isNight" | "offerTotal">;
}

const SERVICE_ORDER = ["protect_ride", "escort", "hourly"];

function share(paid: number, notPaid: number): number | null {
  const settled = paid + notPaid;
  return settled > 0 ? paid / settled : null;
}

function serviceRank(key: string): number {
  const index = SERVICE_ORDER.indexOf(key);
  return index === -1 ? SERVICE_ORDER.length : index;
}

export function summarizeFunnel(rows: FunnelRow[]): FunnelSummary {
  const byKey = new Map<string, FunnelLine>();

  for (const row of rows) {
    if (!row.service_key || row.offer_total === null) continue;
    const isNight = row.is_night === true;
    const offerTotal = Number(row.offer_total);
    const key = `${row.service_key}|${isNight ? "night" : "day"}|${offerTotal.toFixed(2)}`;
    const line =
      byKey.get(key) ??
      ({ serviceKey: row.service_key, isNight, offerTotal, offers: 0, paid: 0, inReview: 0, notPaid: 0, paidShare: null } as FunnelLine);
    line.offers += row.offers ?? 0;
    line.paid += row.paid ?? 0;
    line.inReview += row.in_review ?? 0;
    line.notPaid += row.not_paid ?? 0;
    byKey.set(key, line);
  }

  const lines = [...byKey.values()]
    .map((line) => ({ ...line, paidShare: share(line.paid, line.notPaid) }))
    .sort(
      (a, b) =>
        serviceRank(a.serviceKey) - serviceRank(b.serviceKey) ||
        a.serviceKey.localeCompare(b.serviceKey) ||
        Number(a.isNight) - Number(b.isNight) ||
        a.offerTotal - b.offerTotal
    );

  const totals = lines.reduce(
    (sum, line) => ({
      offers: sum.offers + line.offers,
      paid: sum.paid + line.paid,
      inReview: sum.inReview + line.inReview,
      notPaid: sum.notPaid + line.notPaid,
    }),
    { offers: 0, paid: 0, inReview: 0, notPaid: 0 }
  );

  return { lines, totals: { ...totals, paidShare: share(totals.paid, totals.notPaid) } };
}

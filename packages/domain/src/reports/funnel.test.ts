import { describe, expect, it } from "vitest";
import { summarizeFunnel, type FunnelRow } from "./funnel";

const row = (over: Partial<FunnelRow>): FunnelRow => ({
  service_key: "escort",
  is_night: false,
  offer_total: 99,
  offers: 0,
  paid: 0,
  in_review: 0,
  not_paid: 0,
  ...over,
});

describe("summarizeFunnel", () => {
  it("adds up the days of one service, tariff and price", () => {
    const { lines } = summarizeFunnel([
      row({ offers: 3, paid: 1, not_paid: 2 }),
      row({ offers: 5, paid: 3, not_paid: 1, in_review: 1 }),
    ]);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ serviceKey: "escort", isNight: false, offerTotal: 99, offers: 8, paid: 4, inReview: 1, notPaid: 3 });
  });

  it("measures paid against settled offers only, leaving out the ones in review", () => {
    const { lines } = summarizeFunnel([row({ offers: 10, paid: 3, not_paid: 1, in_review: 6 })]);
    expect(lines[0]?.paidShare).toBe(0.75);
  });

  it("has no share when nothing is settled yet", () => {
    const { lines, totals } = summarizeFunnel([row({ offers: 2, in_review: 2 })]);
    expect(lines[0]?.paidShare).toBeNull();
    expect(totals.paidShare).toBeNull();
  });

  it("keeps day and night, and different prices, apart", () => {
    const { lines } = summarizeFunnel([
      row({ offers: 1, paid: 1 }),
      row({ is_night: true, offer_total: 124, offers: 2, not_paid: 2 }),
      row({ offer_total: 198, offers: 4, paid: 2, not_paid: 2 }),
    ]);
    expect(lines.map((l) => [l.isNight, l.offerTotal, l.offers])).toEqual([
      [false, 99, 1],
      [false, 198, 4],
      [true, 124, 2],
    ]);
  });

  it("lists the services in the order of the app: Protect Ride, Escort, Hourly, then anything else", () => {
    const { lines } = summarizeFunnel([
      row({ service_key: "hourly", offer_total: 338.8, offers: 1 }),
      row({ service_key: "trusted_meet", offer_total: 150, offers: 1 }),
      row({ service_key: "escort", offers: 1 }),
      row({ service_key: "protect_ride", offer_total: 79, offers: 1 }),
    ]);
    expect(lines.map((l) => l.serviceKey)).toEqual(["protect_ride", "escort", "hourly", "trusted_meet"]);
  });

  it("totals everything", () => {
    const { totals } = summarizeFunnel([
      row({ offers: 4, paid: 1, not_paid: 3 }),
      row({ service_key: "protect_ride", offer_total: 79, offers: 6, paid: 2, not_paid: 3, in_review: 1 }),
    ]);
    expect(totals).toEqual({ offers: 10, paid: 3, inReview: 1, notPaid: 6, paidShare: 3 / 9 });
  });

  it("skips rows without a service or a price, and reads missing counts as zero", () => {
    const { lines } = summarizeFunnel([
      row({ service_key: null, offers: 5 }),
      row({ offer_total: null, offers: 5 }),
      row({ offers: null, paid: null, in_review: null, not_paid: null }),
    ]);
    expect(lines).toHaveLength(1);
    expect(lines[0]?.offers).toBe(0);
  });
});

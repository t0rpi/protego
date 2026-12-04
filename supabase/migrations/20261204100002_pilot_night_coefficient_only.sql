-- Pilot prices: only the night coefficient stays on (founder decision,
-- 2026-12-04; replaces the weekend and urgency values of v2.3 Sec21).
--
-- The night coefficient (22:00-06:00 Romanian time, x1.25) is kept: it
-- follows a real cost and is the day/night tariff clients already know.
-- The weekend (x1.15) and urgency (x1.20) coefficients are switched
-- off: weekend evenings are when clients need the service, so the
-- listed hourly price should be the price they pay then, and charging
-- more for a booking made in a hurry does not suit a safety service.
--
-- Switched off, not removed: the columns, compute_quote()'s arithmetic
-- and the pricing-window functions are untouched, so either one comes
-- back by setting its value again from admin. coef_cap stays 1.5.
update public.pricing_config
set
  coef_weekend = 1.00,
  coef_urgent = 1.00;

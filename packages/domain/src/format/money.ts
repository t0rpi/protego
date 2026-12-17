/**
 * Displays an amount in lei the Romanian way: always two decimals, a
 * comma as the decimal mark, a dot between thousands ("1.338,80").
 *
 * Written out by hand instead of Intl.NumberFormat on purpose: the same
 * string has to come out of Hermes (the mobile app), a browser (the web
 * build, the dispatcher console) and Node (tests, server rendering), and
 * those three do not ship identical locale data. Returns the number
 * only — callers add the "lei" label themselves, as they already do.
 */
export function formatMoney(amount: number): string {
  if (!Number.isFinite(amount)) return "—";
  const [whole = "0", fraction = "00"] = Math.abs(amount).toFixed(2).split(".");
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  // A tiny negative rounds to zero; never print "-0,00".
  const negative = amount < 0 && !(whole === "0" && fraction === "00");
  return `${negative ? "-" : ""}${grouped},${fraction}`;
}

/**
 * The same amount for a short label ("de la 79 lei"): whole lei are
 * written without ",00"; anything else keeps both decimals, so a price
 * is never rounded on its way to the screen.
 */
export function formatMoneyShort(amount: number): string {
  const full = formatMoney(amount);
  return full.endsWith(",00") ? full.slice(0, -3) : full;
}

// Small stats helpers: Wilson 95% interval for a proportion, rounding.
export function wilson(k, n, z = 1.96) {
  if (!n) return { p: null, lo: null, hi: null, k, n };
  const p = k / n, d = 1 + (z * z) / n, c = p + (z * z) / (2 * n), m = z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n));
  const r = (x) => Math.round(x * 1000) / 10;
  return { p: r(p), lo: r((c - m) / d), hi: r((c + m) / d), k, n };
}
export const pct = (w) => (w.p === null ? "n/a" : `${w.p}% (${w.k}/${w.n}, 95% CI ${w.lo}-${w.hi}%)`);
export const money = (n) => `$${(Math.round(n * 100) / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

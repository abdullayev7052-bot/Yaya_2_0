// "Multi quyish": one weighed quyma shared out between several products.
// The same file is in mobile/src/fillshare.js (a test keeps the two equal).
// rows: [{ n: units, g: standard grams, lo, hi: allowed grams a unit or null }]; kg: what was used in all.
// Every product gets its standard weight times one common factor, moved only as far as needed to keep
// it inside its own limit. When the total fits nobody's limits, all of them go out by the same share.
// Returns kg per row; they add up to kg exactly.
export function shareFill(rows, kg) {
  const T = Math.round(kg * 1000);
  const x = rows.map((r) => ({
    w: r.n * r.g,
    lo: r.lo != null ? Math.ceil(r.n * r.lo - 1e-6) : r.n * r.g * 0.95,
    hi: r.hi != null ? Math.floor(r.n * r.hi + 1e-6) : r.n * r.g * 1.05,
  }));
  const sum = (f) => x.reduce((a, r) => a + f(r), 0);
  const L = sum((r) => r.lo); const H = sum((r) => r.hi);
  let part;
  if (T > H) part = (r) => (T * r.hi) / H;
  else if (T < L) part = (r) => (T * r.lo) / L;
  else {
    let a = 0; let b = 1000;
    const at = (m) => (r) => Math.min(r.hi, Math.max(r.lo, r.w * m));
    for (let i = 0; i < 80; i++) { const m = (a + b) / 2; if (sum(at(m)) < T) a = m; else b = m; }
    part = at(b);
  }
  // whole grams: the rest goes gram by gram to the largest fractions that still have room
  const out = x.map((r) => { const v = part(r); const f = Math.floor(v + 1e-6); return { f, d: v - f, hi: r.hi }; });
  let rest = T - out.reduce((s, r) => s + r.f, 0);
  const order = out.slice().sort((p, q) => q.d - p.d);
  for (const free of [false, true]) {
    for (let moved = true; rest > 0 && moved;) {
      moved = false;
      for (const r of order) if (rest > 0 && (free || r.f + 1 <= r.hi)) { r.f += 1; rest -= 1; moved = true; }
    }
  }
  return out.map((r) => r.f / 1000);
}

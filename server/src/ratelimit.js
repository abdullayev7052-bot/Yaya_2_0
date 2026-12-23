// Tiny in-memory brute-force guard for login endpoints: after `max` failures
// for the same key within `windowMs`, further attempts are refused until the
// window passes. Good enough for a single-instance server.
export function createLoginGuard({ max = 8, windowMs = 15 * 60 * 1000 } = {}) {
  const fails = new Map();
  const prune = (key, now) => {
    const list = (fails.get(key) || []).filter((t) => now - t < windowMs);
    if (list.length) fails.set(key, list); else fails.delete(key);
    return list;
  };
  return {
    blocked(key, now = Date.now()) {
      const list = prune(key, now);
      return list.length >= max ? Math.ceil((windowMs - (now - list[0])) / 60000) : 0;
    },
    fail(key, now = Date.now()) { fails.set(key, [...prune(key, now), now]); },
    reset(key) { fails.delete(key); },
  };
}

// Fixed-window request counter per key (IP).
export function createRateLimiter({ max, windowMs }) {
  const hits = new Map();
  let windowStart = Date.now();
  return {
    allow(key) {
      const now = Date.now();
      if (now - windowStart > windowMs) { hits.clear(); windowStart = now; }
      const n = (hits.get(key) ?? 0) + 1;
      hits.set(key, n);
      return n <= max;
    },
  };
}

// The same thing sent twice in a row (a double tap on "Saqlash", a second press while the
// first is still on its way): the same session, the same address and the same content,
// leaving out the document's own UUID. A repeat with the SAME UUID is a re-send of the
// same document (a phone retrying after a dropped connection) and always passes: the
// server keeps one of it by the UUID. A refused or failed request may be tried again at once.
export const REPEAT_MSG = "Qisqa vaqtda ko'p urinish amalga oshiryapsiz. Birinchisi yozilgan bo'lishi mumkin — tekshirib ko'ring.";
const ID_KEYS = new Set(['uuid', 'opId', 'op_id', 'clientId', 'client_id', 'requestId']);
const stable = (v) => (Array.isArray(v) ? `[${v.map(stable).join(',')}]`
  : v && typeof v === 'object' ? `{${Object.keys(v).filter((k) => !ID_KEYS.has(k)).sort().map((k) => `${k}:${stable(v[k])}`).join(',')}}` : JSON.stringify(v ?? null));
export function createRepeatGuard({ windowMs = 5000 } = {}) {
  const seen = new Map(); // key → { at, pending, uuid }
  let pruned = Date.now();
  return {
    key(who, method, url, body) { return `${who} ${method} ${url} ${stable(body)}`; },
    // false: refuse it
    start(key, uuid, now = Date.now()) {
      if (now - pruned > 60_000) { for (const [k, e] of seen) if (!e.pending && now - e.at > windowMs) seen.delete(k); pruned = now; }
      const e = seen.get(key);
      if (e && (e.pending || now - e.at < windowMs) && !(uuid && e.uuid === uuid)) return false;
      seen.set(key, { at: now, pending: true, uuid });
      return true;
    },
    end(key, ok, now = Date.now()) {
      if (ok) seen.set(key, { ...seen.get(key), at: now, pending: false });
      else seen.delete(key);
    },
  };
}

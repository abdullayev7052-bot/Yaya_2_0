// @fastify/jwt: tokens of the sample company only, nothing to protect, so they carry no signature.
const enc = (o) => btoa(unescape(encodeURIComponent(JSON.stringify(o))));
const dec = (s) => JSON.parse(decodeURIComponent(escape(atob(s))));
const SPAN = { d: 86400, h: 3600, m: 60, s: 1 };
export function jwt() {}
jwt.isJwt = true;
jwt.api = {
  sign(p, { expiresIn = '1d' } = {}) {
    const iat = Math.floor(Date.now() / 1000); const [, n, u] = /^(\d+)([dhms])$/.exec(expiresIn);
    return `demo.${enc({ ...p, iat, exp: iat + n * SPAN[u] })}.x`;
  },
  verify(t) {
    const p = dec(String(t).split('.')[1]);
    if (!p.exp || p.exp < Date.now() / 1000) throw new Error('expired');
    return p;
  },
};
export function statics() {}
statics.isStatic = true;
export default jwt;

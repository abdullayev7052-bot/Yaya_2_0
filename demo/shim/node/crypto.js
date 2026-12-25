// only for the sample company inside one browser tab: nothing here protects anything
import { Buffer } from 'buffer';
const fill = (n) => { const b = Buffer.alloc(n); globalThis.crypto.getRandomValues(b); return b; };
export const randomBytes = fill;
export const randomUUID = () => { const h = fill(16); h[6] = (h[6] & 15) | 64; h[8] = (h[8] & 63) | 128; const s = h.toString('hex'); return `${s.slice(0, 8)}-${s.slice(8, 12)}-${s.slice(12, 16)}-${s.slice(16, 20)}-${s.slice(20)}`; };
export const randomInt = (a, b) => { if (b === undefined) { b = a; a = 0; } return a + Math.floor(Math.random() * (b - a)); };
export const createHash = () => { let t = ''; return { update(x) { t += x; return this; }, digest: () => { let a = 5381; let b = 52711; for (let i = 0; i < t.length; i++) { const c = t.charCodeAt(i); a = (a * 33) ^ c; b = (b * 33) ^ c; } return (a >>> 0).toString(16).padStart(8, '0') + (b >>> 0).toString(16).padStart(8, '0'); } }; };
const no = () => { throw new Error("Namunada zaxira nusxa ishlamaydi"); };
export const createCipheriv = no; export const createSign = no; export const createDecipheriv = no; export const scryptSync = no;
export default { randomBytes, randomUUID, randomInt, createHash };
/** Only the real server gives the lessons' keys (server/src/app.js). */
export const createHmac = () => { throw new Error('namuna'); };

// Photos of products and staff. The browser crops and shrinks each picture to a
// 320×320 JPEG (≈20–40 KB) before sending it; the server only checks it and keeps it
// in the files table (so it lives in the database and its backups, nothing on disk).
// A record keeps the photo's key; a new photo gets a new key, so its URL can be
// cached for good: /api/public/img/<key>.
import { randomUUID } from 'node:crypto';

const MAX_BYTES = 400 * 1024;
const TYPES = { jpeg: 'image/jpeg', jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp' };

export class ImageError extends Error {}

function decode(dataUrl) {
  const m = /^data:image\/(jpeg|jpg|png|webp);base64,([A-Za-z0-9+/=\s]+)$/.exec(String(dataUrl));
  if (!m) throw new ImageError("Rasm formati noto'g'ri (JPEG, PNG yoki WEBP bo'lsin)");
  const buf = Buffer.from(m[2], 'base64');
  if (!buf.length) throw new ImageError("Rasm bo'sh");
  if (buf.length > MAX_BYTES) throw new ImageError('Rasm juda katta (400 KB dan oshmasin)');
  return { mime: TYPES[m[1]], buf };
}

// photo: undefined → unchanged; null / '' → removed; a data: URL → replaced.
// Call inside the caller's transaction, before or after its own update.
export function setPhoto(db, table, id, photo) {
  if (photo === undefined) return;
  if (!['products', 'users', 'customers'].includes(table)) throw new Error('photo table');
  const old = db.prepare(`SELECT photo FROM ${table} WHERE id = ?`).get(id)?.photo ?? null;
  let key = null;
  if (photo) {
    if (typeof photo === 'string' && !photo.startsWith('data:') && photo === old) return; // the same photo sent back
    const { mime, buf } = decode(photo);
    key = randomUUID().replace(/-/g, '');
    db.prepare('INSERT INTO files (key, mime, data) VALUES (?, ?, ?)').run(`img:${key}`, mime, buf);
  }
  db.prepare(`UPDATE ${table} SET photo = ? WHERE id = ?`).run(key, id);
  if (old) db.prepare('DELETE FROM files WHERE key = ?').run(`img:${old}`);
}

// Throws ImageError when a new photo would be refused (check before creating the record).
export const checkPhoto = (photo) => { if (photo && String(photo).startsWith('data:')) decode(photo); };

export const getImage = (db, key) => (/^[a-f0-9]{32}$/.test(String(key)) ? db.prepare('SELECT mime, data FROM files WHERE key = ?').get(`img:${key}`) : null);

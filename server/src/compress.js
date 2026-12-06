// Compresses text answers (JSON, the web app's scripts, the panel's pages) for clients that
// accept it: Brotli when offered, otherwise gzip. On a slow connection (the shop monoblocks,
// phones in the field) the ~1 MB app bundle shrinks to ~250 KB and the lists to a fraction.
// Small answers, images, video, the desktop exe and ranges are left as they are.
import { constants, brotliCompressSync, createBrotliCompress, createGzip, gzipSync } from 'node:zlib';

const TEXT = /json|text|javascript|svg|xml|wasm/;
const MIN = 1024;
const BR = { params: { [constants.BROTLI_PARAM_QUALITY]: 4 } };

export function addCompression(app) {
  app.addHook('onSend', async (req, reply, payload) => {
    if (payload == null || req.method === 'HEAD' || reply.statusCode < 200 || reply.statusCode === 204 || reply.statusCode === 206 || reply.statusCode === 304) return payload;
    if (reply.getHeader('content-encoding') || req.headers.range) return payload;
    if (!TEXT.test(String(reply.getHeader('content-type') ?? ''))) return payload;
    const ae = String(req.headers['accept-encoding'] ?? '');
    const enc = /\bbr\b/.test(ae) ? 'br' : /\bgzip\b/.test(ae) ? 'gzip' : null;
    if (!enc) return payload;
    const vary = reply.getHeader('vary');
    reply.header('vary', vary ? `${vary}, Accept-Encoding` : 'Accept-Encoding');
    if (typeof payload === 'string' || Buffer.isBuffer(payload)) {
      const buf = Buffer.isBuffer(payload) ? payload : Buffer.from(payload);
      if (buf.length < MIN) return payload;
      reply.header('content-encoding', enc);
      reply.removeHeader('content-length');
      return enc === 'br' ? brotliCompressSync(buf, BR) : gzipSync(buf, { level: 6 });
    }
    if (typeof payload.pipe === 'function') {
      const len = Number(reply.getHeader('content-length'));
      if (len && len < MIN) return payload;
      reply.header('content-encoding', enc);
      reply.removeHeader('content-length');
      return payload.pipe(enc === 'br' ? createBrotliCompress(BR) : createGzip({ level: 6 }));
    }
    return payload;
  });
}

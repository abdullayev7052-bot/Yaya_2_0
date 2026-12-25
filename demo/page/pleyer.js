// Video darslar pleyeri. Videolar saytda ham, qurilmada ham (IndexedDB) shifrlangan holda turadi;
// kalit har safar serverdan olinadi (/demo/kalit/ID) va hech qayerda saqlanmaydi: internet yo'q
// bo'lsa, qurilmadagi nusxa ochilmaydi.
import D from './darslar.js';

const DB = 'yaya-darslar';
let dbp = null;
const db = () => (dbp ??= new Promise((ok, no) => {
  const r = indexedDB.open(DB, 1);
  r.onupgradeneeded = () => r.result.createObjectStore('v');
  r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error);
}));
const tx = async (mode, f) => { const d = await db(); return new Promise((ok, no) => { const r = f(d.transaction('v', mode).objectStore('v')); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); }); };
const name = (id) => `${id}-${D[id].ver}`;
const load = {}; // id -> shu paytdagi yuklash (bitta video ikki marta tortilmaydi)

/** The encrypted file: from the device's storage, or from the site and then kept. `on(bytes)` is called while it comes. */
function file(id, on) {
  const l = (load[id] ??= { subs: new Set(), got: null, p: null });
  if (on) { l.subs.add(on); if (l.got) on(l.got); }
  l.p ??= (async () => {
    const kept = await tx('readonly', (s) => s.get(name(id))).catch(() => null);
    const total = D[id].n.reduce((a, b) => a + b, 0);
    if (kept?.byteLength === total) { l.got = new Uint8Array(kept); l.subs.forEach((f) => f(l.got)); return; }
    const r = await fetch(`v/${name(id)}.bin`); if (!r.ok) throw new Error('video');
    const buf = new Uint8Array(total); let n = 0; const rd = r.body.getReader();
    for (;;) { const { done, value } = await rd.read(); if (done) break; if (n + value.length > total) throw new Error('video'); buf.set(value, n); n += value.length; l.got = buf.subarray(0, n); l.subs.forEach((f) => f(l.got)); }
    if (n !== total) throw new Error('video');
    // eski nusxasi bo'lsa, o'rniga yangisi
    try {
      for (const k of await tx('readonly', (s) => s.getAllKeys())) if (String(k).startsWith(`${id}-`)) await tx('readwrite', (s) => s.delete(k));
      await tx('readwrite', (s) => s.put(buf.buffer, name(id)));
    } catch (e) { console.warn('darslar: xotira', e); }
  })().catch((e) => { delete load[id]; throw e; });
  return l;
}
/** Bo'lim ochilganda uning darslari orqa fonda, birma-bir qurilmaga saqlanadi. */
let turn = 0;
export async function prefetch(ids) {
  const me = ++turn; if (navigator.connection?.saveData) return;
  navigator.storage?.persist?.().catch(() => {});
  for (const id of ids) { if (me !== turn) return; if (load[id]) { await load[id].p.catch(() => {}); continue; } try { await file(id).p; } catch { return; } if (!load[id]?.subs.size) delete load[id]; await new Promise((r) => setTimeout(r, 400)); }
}
async function keyOf(id) {
  const r = await fetch(`kalit/${id}`, { method: 'POST', headers: { 'X-Dars': '1' }, cache: 'no-store' });
  if (!r.ok) throw new Error('kalit');
  return crypto.subtle.importKey('raw', await r.arrayBuffer(), 'AES-GCM', false, ['decrypt']);
}
const iv = (id, i) => { const b = new Uint8Array(12); D[id].ver.match(/../g).forEach((h, k) => { b[k] = parseInt(h, 16); }); new DataView(b.buffer).setUint32(8, i); return b; };

const KO = 'yaya-dars-korildi';
export const seen = () => { try { return JSON.parse(localStorage.getItem(KO)) ?? {}; } catch { return {}; } };
const mark = (id) => { try { localStorage.setItem(KO, JSON.stringify({ ...seen(), [id]: 1 })); } catch { /* xotira yopiq */ } };
export const mmss = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const IC = {
  play: '<path d="M7 4.5v15l13-7.5z"/>', pause: '<path d="M6 4.5h4.2v15H6zM13.8 4.5H18v15h-4.2z"/>',
  full: '<path d="M4 9V4h5v2H6v3zm11-5h5v5h-2V6h-3zM4 15h2v3h3v2H4zm14 0h2v5h-5v-2h3z"/>', back: '<path d="M11 5 3.5 12 11 19v-5h9v-4h-9z"/>',
  vol: '<path d="M4 9v6h4l5 4.5v-15L8 9zm12-1.5v9a5 5 0 0 0 0-9z"/>', mute: '<path d="M4 9v6h4l5 4.5v-15L8 9zm11.5.9L14.1 11.3l1.7 1.7-1.7 1.7 1.4 1.4 1.7-1.7 1.7 1.7 1.4-1.4-1.7-1.7 1.7-1.7-1.4-1.4-1.7 1.7z"/>',
};
const svg = (k) => `<svg viewBox="0 0 24 24" aria-hidden="true">${IC[k]}</svg>`;

/** Darsni ochish: el ichida pleyer. next: keyingi dars id yoki null. cb: {onNext, onTry} */
export function play(el, id, { next, onNext, onTry }) {
  const L = D[id]; const total = L.d; let dead = false;
  el.innerHTML = `<div class="pl" tabindex="-1"><video playsinline disablepictureinpicture disableremoteplayback controlslist="nodownload noplaybackrate noremoteplayback"></video>
<button class="big" aria-label="Boshlash">${svg('play')}</button><div class="wait" role="status">Dars ochilmoqda</div><div class="qz" hidden></div>
<div class="bar"><button data-a="play" aria-label="Boshlash yoki to'xtatish">${svg('play')}</button><button data-a="b10" aria-label="10 soniya orqaga">−10 s</button>
<div class="tl"><div class="bf"></div><div class="fl"></div>${L.q.map((q) => `<i style="left:${(q.at / total) * 100}%"></i>`).join('')}<input type="range" min="0" max="${total}" step="0.1" value="0" aria-label="Dars vaqti"></div>
<span class="tm">0:00 / ${mmss(total)}</span><button data-a="sp" aria-label="Tezlik">1×</button><button data-a="mu" aria-label="Ovoz">${svg('vol')}</button><button data-a="fs" aria-label="To'liq ekran">${svg('full')}</button></div></div>`;
  const $ = (s) => el.querySelector(s); const box = $('.pl'); const v = $('video'); const qz = $('.qz'); const rg = $('input'); const wait = $('.wait'); const big = $('.big');
  const done = new Set(); let asked = null; let hide = 0; let want = true;
  el.oncontextmenu = (e) => e.preventDefault(); v.ondragstart = () => false;
  const fail = (t) => { if (dead) return; big.hidden = true; wait.hidden = false; wait.innerHTML = `${esc(t)}<button>Qayta urinish</button>`; wait.querySelector('button').onclick = () => { stop(); cur = play(el, id, { next, onNext, onTry }); }; };

  const MS = globalThis.ManagedMediaSource ?? globalThis.MediaSource; let url = null; let un = () => {};
  const type = 'video/mp4; codecs="avc1.640028, mp4a.40.2"';
  (async () => {
    if (!MS?.isTypeSupported(type) || !globalThis.crypto?.subtle) { fail("Bu brauzer darsni ocholmaydi. Chrome yoki Edge'da oching."); return; }
    let key; try { key = await keyOf(id); } catch { fail(navigator.onLine ? "Dars ochilmadi. Bir ozdan keyin qayta urinib ko'ring." : 'Darsni ko\'rish uchun internet kerak.'); return; }
    if (dead) return;
    const ms = new MS(); url = URL.createObjectURL(ms); v.src = url; await new Promise((r) => ms.addEventListener('sourceopen', r, { once: true })); URL.revokeObjectURL(url);
    const sb = ms.addSourceBuffer(type); ms.duration = total;
    let i = 0; let from = 0; let busy = false; let got = null;
    const pump = async () => {
      if (busy || dead) return; busy = true;
      try {
        while (!dead && i < L.n.length && got && got.length >= from + L.n[i]) {
          const part = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: iv(id, i) }, key, got.slice(from, from + L.n[i]));
          if (dead) return;
          await new Promise((ok, no) => { sb.addEventListener('updateend', ok, { once: true }); sb.addEventListener('error', () => no(new Error('video')), { once: true }); sb.appendBuffer(part); });
          from += L.n[i]; i += 1;
        }
        if (i === L.n.length && ms.readyState === 'open') ms.endOfStream();
      } catch (e) { console.error(e); fail('Dars ochilmadi. Sahifani yangilang.'); } finally { busy = false; }
      if (!dead && i < L.n.length && got && got.length >= from + L.n[i]) pump();
    };
    const l = file(id, (b) => { got = b; pump(); }); un = () => { l.subs.clear(); l.p?.then(() => { if (!l.subs.size && load[id] === l) delete load[id]; }, () => {}); };
    l.p.catch(() => fail('Internet uzildi, dars to\'liq kelmadi.'));
  })();

  const go = () => { want = true; if (asked) return; if (v.ended) { v.currentTime = 0; done.clear(); } v.play().catch(() => { want = false; big.hidden = false; wait.hidden = true; }); };
  const toggle = () => { if (asked) return; if (v.paused) go(); else { want = false; v.pause(); } };
  v.oncanplay = () => { wait.hidden = true; if (want && v.paused && !asked && !v.ended) go(); };
  v.onwaiting = () => { wait.hidden = false; wait.textContent = 'Yuklanmoqda'; }; v.onplaying = () => { wait.hidden = true; };
  v.onplay = v.onpause = () => { $('[data-a=play]').innerHTML = svg(v.paused ? 'play' : 'pause'); big.hidden = !v.paused || !!asked || v.ended; show(); };
  const show = () => { box.classList.add('on'); clearTimeout(hide); if (!v.paused) hide = setTimeout(() => box.classList.remove('on'), 2600); };
  box.onpointermove = show; v.onclick = big.onclick = toggle;
  const draw = () => { const t = v.currentTime; if (document.activeElement !== rg || !rg.matches(':active')) rg.value = t; $('.fl').style.width = `${(t / total) * 100}%`; $('.tm').textContent = `${mmss(t)} / ${mmss(total)}`; const b = v.buffered; $('.bf').style.width = b.length ? `${(b.end(b.length - 1) / total) * 100}%` : 0; };
  v.onprogress = draw;
  let raf = 0; let last = 0;
  const tick = () => { raf = requestAnimationFrame(tick); check(); };
  const check = () => { const t = v.currentTime; if (!v.paused && !v.seeking) { const q = L.q.find((x) => !done.has(x) && last < x.at && t >= x.at && t - last < 2); if (q) ask(q); } last = t; };
  v.ontimeupdate = () => { draw(); check(); };
  tick();
  v.onended = () => {
    mark(id); draw(); qz.hidden = false; big.hidden = true;
    qz.innerHTML = `<div><h3>Dars tugadi</h3><p>Endi xuddi shu ishni namuna korxonada o'zingiz qilib ko'ring.</p><div class="acts">${onTry ? '<button class="go" data-x="try">O\'zim qilib ko\'raman</button>' : ''}${next ? `<button data-x="next">Keyingi: ${esc(D[next].t)}</button>` : ''}<button data-x="again">Yana ko'rish</button></div></div>`;
    qz.onclick = (e) => { const x = e.target.closest('[data-x]')?.dataset.x; if (x === 'try') onTry(); if (x === 'next') onNext(next); if (x === 'again') { qz.hidden = true; go(); } };
    qz.querySelector('button').focus();
  };
  function ask(q) {
    done.add(q); asked = q; v.pause(); qz.hidden = false; big.hidden = true;
    qz.innerHTML = `<div><small>Savol</small><h3>${esc(q.q)}</h3><div class="ans">${q.a.map((a, i) => `<button data-i="${i}">${esc(a)}</button>`).join('')}</div><p class="why" role="status"></p><div class="acts" hidden><button data-x="back">Shu joyini yana ko'raman</button><button class="go" data-x="on">Davom etamiz</button></div></div>`;
    const end = () => { asked = null; qz.hidden = true; };
    qz.onclick = (e) => {
      const b = e.target.closest('[data-i]'); const x = e.target.closest('[data-x]')?.dataset.x;
      if (b && !b.disabled) {
        const ok = Number(b.dataset.i) === q.ok; b.classList.add(ok ? 'ok' : 'no');
        if (!ok) { b.disabled = true; qz.querySelector('.why').textContent = "Unchalik emas. Yana bir o'ylab ko'ring."; qz.querySelector('.acts').hidden = false; qz.querySelector('[data-x=on]').hidden = true; return; }
        qz.querySelectorAll('[data-i]').forEach((n) => { n.disabled = true; }); qz.querySelector('.why').textContent = `To'g'ri! ${q.why}`; qz.querySelector('.acts').hidden = false; qz.querySelector('[data-x=on]').hidden = false; qz.querySelector('[data-x=back]').hidden = true; qz.querySelector('[data-x=on]').focus();
      }
      if (x === 'on') { end(); go(); }
      if (x === 'back') { end(); done.delete(q); v.currentTime = Math.max(0, q.at - 14); last = v.currentTime; go(); }
    };
    qz.querySelector('button').focus();
  }
  rg.oninput = () => { if (asked) { asked = null; qz.hidden = true; } qz.hidden = true; v.currentTime = Math.min(Number(rg.value), total - 0.1); last = v.currentTime; draw(); if (want && v.paused) go(); };
  const SP = [1, 1.25, 1.5, 0.75]; let sp = 0;
  const act = { play: toggle, b10: () => { v.currentTime = Math.max(0, v.currentTime - 10); last = v.currentTime; if (v.paused && !asked) draw(); },
    sp: () => { sp = (sp + 1) % SP.length; v.playbackRate = SP[sp]; $('[data-a=sp]').textContent = `${SP[sp]}×`; }, mu: () => { v.muted = !v.muted; $('[data-a=mu]').innerHTML = svg(v.muted ? 'mute' : 'vol'); },
    fs: () => { if (document.fullscreenElement) document.exitFullscreen(); else if (box.requestFullscreen) box.requestFullscreen().catch(() => {}); else v.webkitEnterFullscreen?.(); } };
  $('.bar').onclick = (e) => { const a = e.target.closest('[data-a]')?.dataset.a; if (a) act[a](); };
  box.onkeydown = (e) => { if (asked || e.target.closest('.qz')) return; const k = { ' ': 'play', ArrowLeft: 'b10', f: 'fs', m: 'mu' }[e.key]; if (!k || (e.key === ' ' && e.target.closest('button'))) return; if (e.target === rg && e.key === 'ArrowLeft') return; e.preventDefault(); act[k](); };
  box.focus({ preventScroll: true });
  function stop() { if (dead) return; dead = true; un(); cancelAnimationFrame(raf); clearTimeout(hide); v.onended = v.onpause = null; v.pause(); v.removeAttribute('src'); v.load(); el.innerHTML = ''; }
  return { stop };
}
let cur = null;
export const show = (...a) => { cur?.stop(); cur = play(...a); };
export const hide = () => { cur?.stop(); cur = null; };
export { D };

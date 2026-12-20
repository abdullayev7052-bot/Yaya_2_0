// Runs before the app inside its frame: its storage, network, dialogs and printing go to the page around it.
(() => {
  const up = parent; const PRE = document.documentElement.dataset.prefix; const BUNDLE = document.documentElement.dataset.bundle;
  const mem = new Map();
  const store = { getItem: (k) => (mem.has(String(k)) ? mem.get(String(k)) : null), setItem(k, v) { mem.set(String(k), String(v)); }, clear() { mem.clear(); }, key: (i) => [...mem.keys()][i] ?? null, get length() { return mem.size; },
    removeItem(k) { const had = mem.delete(String(k)); if (had && k === `${PRE}kv:session`) up.postMessage({ t: 'out' }, '*'); } };
  // never the real storage: the live app keeps its sign-in under the same address
  for (const n of ['localStorage', 'sessionStorage']) { Object.defineProperty(window, n, { value: store, configurable: true }); if (window[n] !== store) throw new Error('storage'); }
  let n = 0; const wait = new Map(); const BASE = 'https://namuna.local';
  window.fetch = (input, init = {}) => new Promise((ok, no) => {
    const url = typeof input === 'string' ? input : input.url;
    if (!url.startsWith(BASE)) { no(new TypeError('Failed to fetch')); return; }
    const id = ++n; wait.set(id, [ok, no]);
    const h = {}; new Headers(init.headers ?? {}).forEach((v, k) => { h[k] = v; });
    up.postMessage({ t: 'req', id, method: init.method ?? 'GET', url: url.slice(BASE.length), headers: h, body: init.body ?? null }, '*');
    init.signal?.addEventListener('abort', () => { if (wait.delete(id)) no(new DOMException('Aborted', 'AbortError')); });
  });
  // dialogs
  const el = (tag, css, text) => { const x = document.createElement(tag); x.style.cssText = css; if (text != null) x.textContent = text; return x; };
  const FONT = 'font:16px/1.5 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;color:#15163a;';
  const btn = (text, main) => el('button', `${FONT}font-weight:600;min-height:46px;padding:0 22px;border-radius:12px;cursor:pointer;border:1px solid ${main ? '#1B10A3' : '#cfd0e2'};background:${main ? '#1B10A3' : '#fff'};color:${main ? '#fff' : '#15163a'}`, text);
  const sheet = (body, buttons) => {
    const back = el('div', 'position:fixed;inset:0;z-index:99999;background:rgba(16,14,60,.45);display:flex;align-items:center;justify-content:center;padding:16px');
    const box = el('div', `${FONT}background:#fff;border-radius:18px;max-width:460px;width:100%;max-height:92vh;display:flex;flex-direction:column;gap:18px;padding:24px;box-shadow:0 24px 60px rgba(16,14,60,.3)`);
    const row = el('div', 'display:flex;gap:10px;justify-content:flex-end;flex-wrap:wrap');
    for (const [label, main, fn] of buttons) { const x = btn(label, main); x.onclick = () => { back.remove(); fn?.(); }; row.append(x); }
    box.append(body, row); back.append(box); document.body.append(back); row.lastChild.focus();
  };
  const say = (m) => { const d = el('div', 'overflow:auto'); const [a, ...r] = String(m).split('\n\n'); d.append(el('div', 'font-weight:700;font-size:19px;margin-bottom:6px', a)); d.append(el('div', 'white-space:pre-wrap;color:#4c4e6d', r.join('\n\n'))); return d; };
  window.__ask = (m, fn) => sheet(say(m), [["Yo'q", false], ['Ha', true, fn]]);
  window.__tell = (m) => sheet(say(m), [['Tushunarli', true]]);
  window.alert = window.__tell;
  window.open = () => { window.__tell("Namunada ochilmaydi\n\nXarita va qo'ng'iroq faqat haqiqiy ilovada ochiladi."); return null; };
  window.__print = (html) => {
    const d = el('div', 'overflow:auto;border:1px solid #dcdcea;border-radius:12px;background:#fff;padding:12px;min-height:120px'); const root = d.attachShadow({ mode: 'open' });
    const doc = new DOMParser().parseFromString(html, 'text/html'); doc.querySelectorAll('script').forEach((x) => x.remove());
    for (const st of doc.querySelectorAll('style')) { const c = document.createElement('style'); c.textContent = st.textContent.replace(/(^|[\s,{}])(html|body)(?=[\s,{.:])/g, '$1.sheet'); root.append(c); }
    const b = document.createElement('div'); b.className = `sheet ${doc.body.className}`; b.style.cssText = 'margin:0 auto;color:#000'; b.append(...doc.body.childNodes); root.append(b);
    const w = el('div', 'display:flex;flex-direction:column;gap:10px;overflow:hidden'); w.append(el('div', 'font-weight:700;font-size:19px', 'Chek printerga yuboriladi'), el('div', 'color:#4c4e6d', "Monoblokda shu qog'oz printerdan chiqadi."), d);
    sheet(w, [['Yopish', true]]);
  };
  addEventListener('message', (e) => {
    if (e.source !== up) return; const m = e.data ?? {};
    if (m.t === 'res') { const w = wait.get(m.id); if (!w) return; wait.delete(m.id); if (m.error) w[1](new TypeError(m.error)); else w[0](new Response([204, 304].includes(m.status) ? null : m.body, { status: m.status, headers: m.headers })); }
    if (m.t === 'go') {
      const put = (k, v) => mem.set(`${PRE}kv:${k}`, JSON.stringify(v));
      put('serverUrl', BASE); put('deviceId', m.deviceId); put('session', m.session);
      const s = document.createElement('script'); s.src = BUNDLE; document.body.append(s);
    }
  });
  addEventListener('error', (e) => up.postMessage({ t: 'err', text: `${e.message} ${e.filename}:${e.lineno}` }, '*'));
  addEventListener('DOMContentLoaded', () => up.postMessage({ t: 'hello' }, '*'));
})();

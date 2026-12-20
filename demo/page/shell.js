const $ = (i) => document.getElementById(i);
const P = {
  omborchi: ['Aziz', 'Omborchi'], sotuvchi: ['Nilufar', 'Sotuvchi'], buxgalter: ['Sevara', 'Buxgalter'], rahbar: ['Barcha ruxsatlar bilan', 'Rahbar'],
  texnolog: ['Dilnoza', 'Texnolog'], quyuvchi: ['Malika', 'Quyuvchi'], qadoqlovchi: ['Zuhra', 'Qadoqlovchi'], issiqxona: ['Sardor', 'Issiqxona va Sovuqxona'], qopqoq: ['Bobur', 'Qopqoq yopuvchi'], qayta: ['Nodir', 'Qayta ishlovchi'],
  sutchi: ['Olim', "Sut yig'uvchi"], agent1: ['Alisher', 'Agent, telefonda'], agent2: ['Botir', 'Agent, telefonda'], agent3: ['Zafar', 'Agent, telefonda'],
};
const GROUPS = [['Ombor, savdo va hisob', ['omborchi', 'sotuvchi', 'buxgalter', 'rahbar']], ['Ishlab chiqarish', ['texnolog', 'quyuvchi', 'qadoqlovchi', 'issiqxona', 'qopqoq', 'qayta']], ["Sut yig'ish va agentlar", ['sutchi', 'agent1', 'agent2', 'agent3']]];
const JOBS = [
  { t: "Sut qabul qilish", s: "Yig'uvchidan omborga", steps: [
    ['omborchi', "Bugungi ishlarda Olimning smenasini oching, qancha sut kelganini tekshirib, «Qabul qilish»ni bosing."],
    ['sutchi', "Endi «Smenani ochish»ni bosing: xonadonni tanlab, olingan sutni yozing. Oxirida smenani yoping."],
    ['texnolog', "«Ishlab chiqarish», keyin «Smenani yopish»: separatordan chiqqan qaymoqni yozing, ⬇ belgisi bilan Olimning smenasini tanlang, yo'qotishni sababi bilan kiriting."],
    ['buxgalter', "«Moliya», keyin «Balanslar»: har bir xonadonga qancha to'lash kerakligi o'zi hisoblangan."]] },
  { t: "Ishlab chiqarish: texnologdan omborgacha", s: "Pishirish, quyish, Issiqxona, Sovuqxona, qopqoq, qabul", steps: [
    ['texnolog', "«Ishlab chiqarish»ni oching, rejadan «Smetana quyma»ni tanlang, sarflangan xomashyoni yozib boshlang va nechta chiqqanini yozib yakunlang."],
    ['quyuvchi', "«Qatiq quyma» yonidagi «Boshlash»ni bosing: nechta idish va necha kg ketganini yozing, keyin yakunlang. Partiya kartasi ochiladi."],
    ['issiqxona', "Kelgan qatiqni sanab tasdiqlang. Keyin xuddi shuni «Sovuqxona»da ham qiling."],
    ['qopqoq', "Qopqog'i yopilgan sonni yozing. Kam yozib ko'ring: ilova qolgani keyinmi yoki yo'qmi, deb so'raydi."],
    ['omborchi', "«Ishlab chiqarish»da «Kefir 1 l»ni oching: quyilgan 60 ta, kelgani 59 ta. Farq kimdan ketganini tanlab qabul qiling. Qoldiq faqat shundan keyin ko'payadi."]] },
  { t: "Qadoqlash", s: "Tvorogni paketlash va omborga topshirish", steps: [
    ['qadoqlovchi', "«Tvorog (kg)» yonidagi «Boshlash»ni bosing, paket soni va ketgan kg ni yozib yakunlang."],
    ['omborchi', "«Ishlab chiqarish»da qadoqlangan tvorog va qaymoqni qabul qiling."]] },
  { t: "Buyurtmalarni tasdiqlash, yetmasa o'zgartirish", s: "Agentlar yozgan buyurtmalar", steps: [
    ['omborchi', "«Agent», keyin «Tasdiqlash». Avval «Yetadiganlarini tasdiqlash»ni bosing. «Dilshod savdo»ga qatiq yetmaydi: sonini o'zgartiring yoki «Borini qo'yish»ni bosib tasdiqlang."],
    ['agent3', "Agent «Marshrut»da tasdiqlangan buyurtmalar bo'yicha kimga borishini ko'radi."]] },
  { t: "Agentga yuk berish", s: "Yuklama, savat, agentning qabul qilishi", steps: [
    ['omborchi', "«Agent», keyin «Yuklama». Botirni oching: buyurtmalar o'zi yig'ilgan. Zaxira va savat sonini yozib, «Agentga yuborish»ni bosing."],
    ['agent2', "Agent telefonida «Jo'natmani tasdiqlash»ni ochadi, sanaydi va qabul qiladi."],
    ['agent2', "«Marshrut»dan do'konni oching: yuk topshiring, pul oling va keyingi buyurtmani yozing."]] },
  { t: "Agentdan qaytgan yuk va pul", s: "Kechki qaytarish, savat, kassa topshirish", steps: [
    ['omborchi', "Botir kecha telefonidan yukini qaytargan. «Agent», keyin «Qaytarish»: mahsulot va savatni sanab qabul qiling. Muddati o'tgani alohida turadi."],
    ['omborchi', "«Kassa olish»da agentlar topshirgan pul va xarajatlarni tekshirib tasdiqlang."],
    ['agent2', "Agentning «Kassa» bo'limida topshirgan puli qabul qilingani ko'rinadi."]] },
  { t: "Do'konda sotish va qaytarib olish", s: "Savdo, qarzga berish, chek", steps: [
    ['sotuvchi', "«Savdo»ni oching: mahsulotlarni bosing, sonini yozing, «Sotish»ni bosing va to'lov turini tanlang. Chek chiqadi. Qarzga berish uchun mijozni tanlang."],
    ['sotuvchi', "«Savdolar»da chekni ochib, xato bo'lsa tuzating yoki bekor qiling."]] },
  { t: "Inventarizatsiya va hisobdan chiqarish", s: "Sanash, kamomad, singan, muddati o'tgan", steps: [
    ['omborchi', "«Ombor», keyin «Inventarizatsiya»: turini tanlang, haqiqiy sonini yozing va farqlarni ko'ring. Farq chiqsa, uni rahbar o'z panelida hal qiladi."],
    ['rahbar', "Rahbarga kamomad haqida xabar keladi. Kim hisobiga ekanini u boshqaruv panelida tanlaydi (panel bu namunada yo'q)."],
    ['omborchi', "«Hisobdan chiqarish»: singan yoki to'kilgan mahsulotni sababi bilan yozing. «Yaroqsizga o'tkazish»: muddati o'tganini ajrating."]] },
  { t: "Muddati o'tgan mahsulotni qayta ishlash", s: "Idish va etiketka qaytadi, qatiqdan suzma chiqadi", steps: [
    ['qayta', "«Ishlab chiqarish», keyin «Qayta ishlash»: qatiqni tanlab boshlang, so'ng nechta idish va necha kg suzma chiqqanini yozing."],
    ['omborchi', "«Ombor»da suzma va yuvilgan idishlar qoldiqqa qo'shilganini ko'ring."]] },
  { t: "Pul, qarzlar va umumiy natija", s: "Kassa, balanslar, Dashboard", steps: [
    ['buxgalter', "«Moliya»: kassalardagi pul, kirim va chiqim. «Balanslar»: kim bizga, biz kimga qarzmiz."],
    ['rahbar', "«Dashboard»: kun bo'yicha ishlab chiqarish, ombor, savdo va foyda bitta joyda. Yuqoridagi ‹ belgisi bilan kechagi kunni oching."]] },
];
const isAgent = (k) => k.startsWith('agent');
const ini = (n) => n.slice(0, 1);
$('people').innerHTML = GROUPS.map(([t, l], i) => `${i ? `<h3>${t}</h3>` : `<h2>Xodimlar</h2><h3>${t}</h3>`}<div class="people">${l.map((k) => `<button data-k="${k}"><i>${ini(k === 'rahbar' ? 'R' : P[k][0])}</i><span><strong>${P[k][1]}</strong><span>${P[k][0]}</span></span></button>`).join('')}</div>`).join('');
$('jobs').innerHTML = JOBS.map((j, i) => `<button data-j="${i}"><strong>${j.t}</strong><span>${j.s}</span></button>`).join('');

let api = null; let seed = null; let frame = null; let cur = null; let guide = null;
const say = (t, v) => { $('lText').textContent = t; if (v != null) $('lBar').value = v; };
async function boot(fresh) {
  $('load').hidden = false;
  try {
    if (!api) { say('Ilova yuklanmoqda', 1); api = await import('./server.js'); }
    if (!seed) { say("Namuna ma'lumotlar yuklanmoqda", 2); const b = atob((await import('./sample.js')).default); seed = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) seed[i] = b.charCodeAt(i); }
    say('Korxona ochilmoqda', 3); await new Promise((r) => setTimeout(r, 30));
    await api.start(seed, { fresh });
    $('load').hidden = true; window.__yaya = api;
  } catch (e) { console.error(e); say("Namuna ochilmadi. Sahifani yangilang yoki boshqa brauzerda (Chrome, Edge) ochib ko'ring."); $('lBar').hidden = true; }
}
const close = () => { frame?.remove(); frame = null; cur = null; };
function home() { close(); guide = null; paint(); }
function paint() {
  const on = !!cur; $('home').hidden = on; $('stage').style.display = on ? (isAgent(cur) ? 'flex' : 'block') : 'none'; $('stage').className = on && isAgent(cur) ? 'phone' : '';
  $('bHome').hidden = !on; $('who').textContent = on ? cur === 'rahbar' ? 'Rahbar' : `${P[cur][0]}, ${P[cur][1].toLowerCase()}` : 'Namuna korxona'; if (on) $('pName').textContent = `${P[cur][0]}ning telefoni`;
  $('guide').hidden = !guide; if (guide) { const j = JOBS[guide.j]; const s = j.steps[guide.i]; $('gTop').textContent = `${j.t}: ${guide.i + 1}-qadam, jami ${j.steps.length}. ${P[s[0]][1].split(',')[0]}${s[0] === 'rahbar' ? '' : ` (${P[s[0]][0]})`}`; $('gText').textContent = s[1]; $('gPrev').disabled = !guide.i; $('gNext').textContent = guide.i === j.steps.length - 1 ? 'Tugatish' : 'Keyingi'; }
}
function open(k, again) {
  if (cur === k && frame && !again) { paint(); return; }
  close(); cur = k; frame = document.createElement('iframe'); frame.title = `${P[k][1]} ilovasi`; frame.src = isAgent(k) ? 'agent.html' : 'app.html'; $('stage').append(frame); paint();
}
const step = (j, i) => { if (i >= JOBS[j].steps.length) { home(); return; } guide = { j, i }; open(JOBS[j].steps[i][0]); };
addEventListener('message', async (e) => {
  if (!frame || e.source !== frame.contentWindow) return; const m = e.data ?? {}; const to = frame.contentWindow;
  if (m.t === 'hello') { const s = await api.signIn(cur); to.postMessage({ t: 'go', session: { token: s.token, user: s.user }, deviceId: `namuna-${cur}` }, '*'); }
  if (m.t === 'req') { try { const r = await api.request(m); to.postMessage({ t: 'res', id: m.id, ...r }, '*'); } catch (x) { console.error(x); to.postMessage({ t: 'res', id: m.id, error: 'Failed to fetch' }, '*'); } }
  if (m.t === 'out') home();
  if (m.t === 'err') (window.__frameErrors ??= []).push(m.text);
});
$('people').onclick = (e) => { const b = e.target.closest('[data-k]'); if (b) { guide = null; open(b.dataset.k); } };
$('jobs').onclick = (e) => { const b = e.target.closest('[data-j]'); if (b) step(Number(b.dataset.j), 0); };
$('bHome').onclick = home; $('gPrev').onclick = () => step(guide.j, guide.i - 1); $('gNext').onclick = () => step(guide.j, guide.i + 1); $('gEnd').onclick = () => { guide = null; paint(); };
$('bReset').onclick = () => $('ask').showModal(); $('aNo').onclick = () => $('ask').close();
$('aYes').onclick = async () => { $('ask').close(); home(); await boot(true); };
boot(false);

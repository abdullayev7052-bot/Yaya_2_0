// "Hisobotlar": the agent's own trade as dashboards. A period against the one before it, filters by
// shop and product, and one figure (Savdo / Foyda / Soni / Qaytarish) that the chart, the growth
// and the rankings follow. Tapping a shop or a product in a ranking filters by it.
import { useState } from 'react';
import { Pressable, View } from 'react-native';
import { C } from '../ui';
import { r2, useAgent, useRemote } from './core';
import { Btn, Chips, Fig, Grid, Icon, Muted, Period, Row, Screen, Tx, Warn, box, choose, half, useNav, useWidth } from './kit';
import { pickShop } from './forms';
import { chooseAgent, chooseShop } from './sup';
import { OLD } from './more';
import { addDays, dm, num, raw, som } from './t';

const WD = ['Ya', 'Du', 'Se', 'Cho', 'Pa', 'Ju', 'Sha'];
const wday = (d) => new Date(`${d}T00:00:00Z`).getUTCDay();
const span = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5);
// the period and the same number of days before it; what that one is called
function ranges(k, t, own) {
  if (k === 'y') { const y = addDays(t, -1); return { from: y, to: y, prevFrom: addDays(y, -1), prevTo: addDays(y, -1), was: 'undan oldingi kun' }; }
  if (k === 'w') { const m = addDays(t, -((wday(t) + 6) % 7)); return { from: m, to: t, prevFrom: addDays(m, -7), prevTo: addDays(t, -7), was: "o'tgan hafta" }; }
  if (k === 'm') {
    const a = `${t.slice(0, 7)}-01`; const end = addDays(a, -1); const p = `${end.slice(0, 7)}-01`; const same = addDays(p, span(a, t));
    return { from: a, to: t, prevFrom: p, prevTo: same > end ? end : same, was: "o'tgan oy" };
  }
  if (k === 'c') { const n = span(own[0], own[1]) + 1; return { from: own[0], to: own[1], prevFrom: addDays(own[0], -n), prevTo: addDays(own[0], -1), was: `oldingi ${n} kun` }; }
  return { from: t, to: t, prevFrom: addDays(t, -1), prevTo: addDays(t, -1), was: 'kecha' };
}
const METRIC = { sale: 'Savdo', profit: 'Foyda', qty: 'Soni', returns: 'Qaytarish', orders: 'Buyurtmalar' };
const MAIN = ['sale', 'profit', 'qty', 'returns'];
const show = (m, v) => (m === 'qty' ? num(v) : som(v));

// growth in percent, with its sign and arrow; a fall of returns is the good one
function Delta({ now, prev, bad }) {
  if (!prev && !now) return <Tx size={13} color={C.muted} grow={0.4}>—</Tx>;
  if (!prev) return <Tx size={13} bold="700" color={bad ? C.err : C.ok} grow={0.4}>yangi</Tx>;
  const p = Math.round(((now - prev) / Math.abs(prev)) * 1000) / 10;
  const up = p > 0; const col = !p ? C.muted : up !== !!bad ? C.ok : C.err;
  return <Tx size={13} bold="800" color={col} grow={0.4}>{`${!p ? '' : up ? '▲ +' : '▼ −'}${num(Math.abs(p))}%`}</Tx>;
}
function Stat({ label, value, now, prev, was, bad, on, onPress }) {
  const w = half(useWidth());
  return (
    <Pressable onPress={onPress} disabled={!onPress} accessibilityRole="button" accessibilityState={{ selected: !!on }} style={[box, { width: w, padding: 12, gap: 3 }, on && { borderColor: C.accent, borderWidth: 2, padding: 11 }]}>
      <Tx size={13} color={C.muted} grow={0.5}>{label}</Tx>
      <Fig size={21} width={w - 26}>{value}</Fig>
      {prev === undefined ? <Tx size={12} color={C.muted} grow={0.3}>{was}</Tx> : <View style={{ flexDirection: 'row', gap: 5, flexWrap: 'wrap' }}><Delta now={now} prev={prev} bad={bad} /><Tx size={12} color={C.muted} grow={0.3}>{was}</Tx></View>}
    </Pressable>
  );
}

// one figure by day (by week when the period is long); a tap on a column tells its sum
function Columns({ days, m, from, to }) {
  const [pick, setPick] = useState(null);
  const weekly = days.length > 35;
  const list = []; const by = new Map();
  for (const d of days) {
    const k = weekly ? addDays(d.day, -((wday(d.day) + 6) % 7)) : d.day;
    if (!by.has(k)) { by.set(k, { k, a: d.day, v: 0 }); list.push(by.get(k)); }
    const x = by.get(k); x.b = d.day; x.v = r2(x.v + d[m]);
  }
  const H = 120; const max = Math.max(0, ...list.map((x) => x.v)); const min = Math.min(0, ...list.map((x) => x.v)); const all = max - min || 1;
  const sel = list.find((x) => x.k === pick) ?? list[list.length - 1];
  const step = Math.ceil(list.length / 7);
  const top = list.reduce((a, x) => (x.v > (a?.v ?? 0) ? x : a), null);
  return (
    <View style={[box, { padding: 12, gap: 8 }]}>
      <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 8 }}>
        <View style={{ flex: 1 }}><Tx bold="800" size={16}>{`${METRIC[m]}, ${weekly ? "haftalar bo'yicha" : "kunlar bo'yicha"}`}</Tx><Muted>{weekly ? `${dm(sel.a)} — ${dm(sel.b)}` : dm(sel.a)}</Muted></View>
        <Tx bold="800" size={18} grow={0.5}>{show(m, sel.v)}</Tx>
      </View>
      <View style={{ height: H, flexDirection: 'row', gap: 2 }}>
        {list.map((x) => {
          const h = x.v ? Math.max(3, (Math.abs(x.v) / all) * H) : 0; const out = x.b < from || x.a > to;
          return (
            <Pressable key={x.k} onPress={() => setPick(x.k)} accessibilityLabel={`${dm(x.a)}: ${show(m, x.v)}`} style={{ flex: 1, height: H, alignItems: 'center' }}>
              <View style={{ position: 'absolute', height: h, width: '82%', maxWidth: 34, backgroundColor: C.accent, opacity: x === sel ? 1 : out ? 0.22 : 0.55,
                ...(x.v < 0 ? { top: (max / all) * H, borderBottomLeftRadius: 4, borderBottomRightRadius: 4 } : { bottom: (-min / all) * H, borderTopLeftRadius: 4, borderTopRightRadius: 4 }) }} />
            </Pressable>
          );
        })}
        <View pointerEvents="none" style={{ position: 'absolute', left: 0, right: 0, bottom: (-min / all) * H, height: 1, backgroundColor: C.line }} />
      </View>
      <View style={{ flexDirection: 'row', gap: 2 }}>
        {list.map((x, i) => (
          <View key={x.k} style={{ flex: 1, alignItems: 'center', overflow: 'visible' }}>
            {i % step === 0 ? <Tx size={11} grow={0} color={x === sel ? C.text : C.muted} bold={x === sel ? '700' : undefined} style={{ width: 44, textAlign: 'center' }}>{list.length <= 7 && !weekly ? `${WD[wday(x.k)]} ${Number(x.a.slice(8))}` : `${Number(x.a.slice(8))}.${x.a.slice(5, 7)}`}</Tx> : null}
          </View>
        ))}
      </View>
      {top && list.length > 1 ? <Muted>{`Eng yuqori: ${weekly ? `${dm(top.a)} haftasi` : dm(top.a)}, ${show(m, top.v)}`}</Muted> : null}
    </View>
  );
}

// what sells best: the sum, its share, a bar, growth; tapping a row filters by it
function Rank({ title, rows, m, note, onPick, empty }) {
  const [all, setAll] = useState(false);
  const list = rows.filter((r) => r[m] || r.prev[m]).sort((a, b) => b[m] - a[m]);
  const sum = list.reduce((a, r) => a + Math.max(0, r[m]), 0); const max = Math.max(1, ...list.map((r) => r[m]));
  return (
    <View style={[box, { padding: 12, gap: 4 }]}>
      <Tx bold="800" size={16}>{title}</Tx>
      {!list.length ? <Muted>{empty}</Muted> : null}
      {(all ? list : list.slice(0, 5)).map((r, i) => (
        <Pressable key={r.id} onPress={() => onPick(r)} accessibilityRole="button" style={({ pressed }) => [{ paddingVertical: 8, gap: 5, borderTopWidth: i ? 1 : 0, borderTopColor: C.line }, pressed && { opacity: 0.6 }]}>
          <View style={{ flexDirection: 'row', gap: 8, alignItems: 'flex-start' }}>
            <Tx bold="800" size={14} grow={0.4} color={C.muted} style={{ width: 22 }}>{`${i + 1}`}</Tx>
            <View style={{ flex: 1 }}><Tx bold="700">{raw(r.name)}</Tx>{note(r) ? <Muted>{note(r)}</Muted> : null}</View>
            <View style={{ alignItems: 'flex-end' }}>
              <Tx bold="800" grow={0.6}>{show(m, r[m])}</Tx>
              <View style={{ flexDirection: 'row', gap: 6 }}>{sum > 0 && r[m] > 0 ? <Tx size={13} color={C.muted} grow={0.4}>{`${Math.round((r[m] / sum) * 100)}%`}</Tx> : null}<Delta now={r[m]} prev={r.prev[m]} bad={m === 'returns'} /></View>
            </View>
          </View>
          <View style={{ height: 6, borderRadius: 3, backgroundColor: C.accentSoft, marginLeft: 30 }}><View style={{ height: 6, borderRadius: 3, backgroundColor: C.accent, width: `${Math.max(0, (r[m] / max) * 100)}%` }} /></View>
        </Pressable>
      ))}
      {list.length > 5 ? <Btn kind="ghost" label={all ? 'Qisqartirish' : `Hammasi: ${list.length} ta`} onPress={() => setAll(!all)} /> : null}
    </View>
  );
}

const GROW = { day: ['Bugun', 'kechaga nisbatan'], week: ['Shu hafta', "o'tgan haftaga nisbatan"], month: ['Shu oy', "o'tgan oyga nisbatan"] };
export function Report() {
  const st = useAgent(); const nav = useNav();
  const [k, setK] = useState('d'); const [own, setOwn] = useState([addDays(st.today, -13), st.today]);
  const [m, setM] = useState('sale'); const [shopId, setShop] = useState(null); const [pid, setPid] = useState(null);
  const p = ranges(k, st.today, own);
  const shop = shopId == null ? null : st.shop(shopId);
  const r = useRemote(`/my/dash?from=${p.from}&to=${p.to}&prevFrom=${p.prevFrom}&prevTo=${p.prevTo}${shopId ? `&shopId=${shopId}` : ''}${pid ? `&productId=${pid}` : ''}`);
  const d = r.data; const free = !shopId && !pid;
  // today's own figures count the actions not sent yet, too
  const here = k === 'd' && free;
  const now = { ...(d?.total ?? { sale: 0, returns: 0, qty: 0, profit: 0, visits: 0 }), ...(here ? { sale: st.sale, returns: st.returnsSum, profit: st.profit } : {}) };
  const prev = d?.prev ?? { sale: 0, returns: 0, qty: 0, profit: 0, visits: 0 };
  const net = r2(now.sale - now.returns);
  const pct = (a, b) => (b > 0 ? `${num(Math.round((a / b) * 1000) / 10)}%` : '—');
  const names = Object.fromEntries([...(d?.shops ?? []).map((x) => [`s${x.id}`, x.name]), ...(d?.products ?? []).map((x) => [`p${x.id}`, x.name])]);
  const best = (key, id) => (d?.cells ?? []).filter((c) => c[key] === id && c[m] > 0).sort((a, b) => b[m] - a[m])[0];
  const word = { sale: 'savdo', profit: 'foyda', qty: 'soni', returns: 'qaytarish', orders: 'buyurtmalar' }[m];
  const goods = [...new Map([...st.std, ...(d?.products ?? [])].map((x) => [x.id, x])).values()];
  const pname = pid ? goods.find((x) => x.id === pid)?.name ?? st.product[pid]?.name ?? `#${pid}` : null;
  const sname = shopId ? shop?.name ?? names[`s${shopId}`] ?? `#${shopId}` : null;
  const clear = (on) => <Pressable onPress={on} hitSlop={12} accessibilityLabel="Filtrni olib tashlash"><Icon n="x" size={20} color={C.muted} /></Pressable>;
  return (
    <Screen title="Hisobotlar">
      <Chips options={[['d', 'Bugun'], ['y', 'Kecha'], ['w', 'Shu hafta'], ['m', 'Shu oy'], ['c', 'Davr']]} value={k} onChange={setK} />
      {k === 'c' ? <Period from={own[0]} to={own[1]} onChange={(a, b) => setOwn([a, b])} /> : null}
      <Row icon="building-store" tone={shopId ? 'ok' : undefined} label={shopId ? raw(sname) : "Hamma do'konlar"} badge={shopId ? clear(() => setShop(null)) : null} onPress={() => pickShop(st, setShop, { only: (s) => typeof s.id === 'number' })} />
      <Row icon="milk" tone={pid ? 'ok' : undefined} label={pid ? raw(pname) : 'Hamma mahsulotlar'} badge={pid ? clear(() => setPid(null)) : null} onPress={() => choose({ title: 'Mahsulotni tanlang', items: goods.map((x) => ({ key: x.id, label: x.name, icon: 'milk' })), fn: setPid, empty: "Mahsulot yo'q" })} />
      {r.old ? <Warn icon="wifi-off" text={OLD} /> : null}{r.err ? <Warn tone="err" text={r.err} /> : null}
      {st.unsent.length ? <Muted>{here ? `${st.unsent.length} ta sinxronlanmagan amal yuqoridagi savdo, foyda va qaytarishga kirgan, grafik va reytingga hali kirmagan.` : `${st.unsent.length} ta sinxronlanmagan amal bu hisobga hali kirmagan.`}</Muted> : null}
      <Grid>
        {MAIN.map((x) => <Stat key={x} label={{ sale: 'Savdo hajmi', profit: 'Sof foyda', qty: 'Sotilgan soni', returns: 'Qaytarish' }[x]} value={d || (here && x !== 'qty') ? show(x, now[x]) : '…'} now={now[x]} prev={d ? prev[x] : 0} was={p.was} bad={x === 'returns'} on={m === x} onPress={() => setM(x)} />)}
        <Stat label="Foyda foizi" value={pct(now.profit, net)} was="savdodan" /><Stat label="Qaytarish foizi" value={pct(now.returns, now.sale)} was="savdodan" />
        {!pid ? <Stat label="Tashriflar" value={num(now.visits)} now={now.visits} prev={prev.visits} was={p.was} /> : null}
        {free ? <Stat label="Hali olinmagan foyda" value={som(st.left)} was="Foydani olish" onPress={() => nav.go('profit')} /> : null}
        {d?.orders ? <>
          <Stat label="Buyurtmalar summasi" value={som(d.orders.sum)} now={d.orders.sum} prev={d.orders_prev?.sum ?? 0} was={`${num(d.orders.count)} ta · ${p.was}`} on={m === 'orders'} onPress={() => setM('orders')} />
          <Stat label="Tasdiqlangan" value={pct(d.orders.confirmed, d.orders.total)} was="buyurtmalardan" />
          <Stat label="Bekor qilganlarim" value={pct(d.orders.cancelled_after, d.orders.confirmed)} was="tasdiqlangandan keyin" />
          {d.writeoffs != null ? <Stat label="Hisobdan chiqarish" value={som(d.writeoffs)} now={d.writeoffs} prev={d.writeoffs_prev ?? 0} was={p.was} bad onPress={() => nav.go('writeoff')} /> : null}
        </> : null}
      </Grid>
      <Muted>Savdo, foyda, soni, qaytarish yoki buyurtmalarni bossangiz, pastdagi o'sish, grafik va reytinglar shuni ko'rsatadi.</Muted>
      {d ? <>
        <View style={[box, { padding: 12, gap: 4 }]}>
          <Tx bold="800" size={16}>{`O'sish: ${word}`}</Tx>
          {d.growth.map((g, i) => (
            <View key={g.key} style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 8, borderTopWidth: i ? 1 : 0, borderTopColor: C.line }}>
              <View style={{ flex: 1 }}><Tx bold="700">{GROW[g.key][0]}</Tx><Muted>{GROW[g.key][1]}</Muted></View>
              <View style={{ alignItems: 'flex-end' }}><Tx bold="800" grow={0.6}>{show(m, g.now[m])}</Tx><Tx size={13} color={C.muted} grow={0.4}>{show(m, g.prev[m])}</Tx></View>
              <View style={{ minWidth: 78, alignItems: 'flex-end' }}><Delta now={g.now[m]} prev={g.prev[m]} bad={m === 'returns'} /></View>
            </View>
          ))}
          <Muted>Hafta va oy bir xil kunlar soni bilan solishtiriladi: dushanbadan yoki oy boshidan shu kungacha.</Muted>
        </View>
        <Columns days={d.days} m={m} from={d.from} to={d.to} />
        {!shopId ? <Rank key={`s${m}${pid}`} m={m} rows={d.shops} title={{ sale: "Yaxshi sotayotgan do'konlar", profit: "Ko'p foyda keltirgan do'konlar", qty: "Ko'p mahsulot olgan do'konlar", returns: "Ko'p qaytargan do'konlar", orders: "Ko'p buyurtma bergan do'konlar" }[m]} empty="Bu davrda savdo yo'q"
          note={(x) => { const c = !pid && best('shop', x.id); return c ? `Birinchi: ${raw(names[`p${c.product}`])}, ${show(m, c[m])}` : null; }} onPick={(x) => setShop(x.id)} /> : null}
        {!pid ? <Rank key={`p${m}${shopId}`} m={m} rows={d.products} title={{ sale: shopId ? "Bu do'konda yaxshi ketayotganlar" : 'Yaxshi ketayotgan mahsulotlar', profit: "Ko'p foyda keltirgan mahsulotlar", qty: "Ko'p sotilgan mahsulotlar", returns: "Ko'p qaytgan mahsulotlar", orders: "Ko'p buyurtma qilingan mahsulotlar" }[m]} empty="Bu davrda savdo yo'q"
          note={(x) => { const c = !shopId && best('product', x.id); return c ? `Birinchi: ${raw(names[`s${c.shop}`])}, ${show(m, c[m])}` : null; }} onPick={(x) => setPid(x.id)} /> : null}
        {shop ? <Row icon="building-store" label="Do'kon kartasini ochish" onPress={() => nav.go('shop', { shopId: shop.id })} /> : null}
      </> : r.busy ? <Muted>Yuklanmoqda…</Muted> : null}
      <Muted>Foyda: do'konga sotilganidan qaytarish va mahsulotning 1-narxi ayrilgan.</Muted>
    </Screen>
  );
}

// a share of the whole: its name, count, percent and bar
const Share = ({ label, n, v, color, icon }) => (
  <View style={{ gap: 4 }}>
    <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}><View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 4 }}><Tx bold="600" style={{ flexShrink: 1 }}>{label}</Tx>{icon ? <Icon n={icon} size={18} color={C.muted} /> : null}</View><Muted>{n}</Muted><Tx bold="800" style={{ minWidth: 58, textAlign: 'right' }} grow={0.5}>{v == null ? '—' : `${num(v)}%`}</Tx></View>
    <View style={{ height: 6, borderRadius: 3, backgroundColor: C.accentSoft }}><View style={{ height: 6, borderRadius: 3, backgroundColor: color, width: `${v ?? 0}%` }} /></View>
  </View>
);
// The supervisor's "Hisobotlar": the same dashboards for all the agents together or for one of them,
// with what became of the orders; the profit is not there (the server does not send it either).
export function SupReport({ agentId: a0 }) {
  const st = useAgent(); const nav = useNav();
  const [k, setK] = useState('d'); const [own, setOwn] = useState([addDays(st.today, -13), st.today]);
  const [m, setM] = useState('sale'); const [agentId, setAgent] = useState(a0 ?? null); const [shopId, setShop] = useState(null); const [pid, setPid] = useState(null);
  const p = ranges(k, st.today, own); const people = useRemote('/sup/agents').data?.rows ?? []; const shops = useRemote('/sup/shops').data?.rows ?? [];
  const r = useRemote(`/sup/dash?from=${p.from}&to=${p.to}&prevFrom=${p.prevFrom}&prevTo=${p.prevTo}${agentId ? `&agentId=${agentId}` : ''}${shopId ? `&shopId=${shopId}` : ''}${pid ? `&productId=${pid}` : ''}`);
  const d = r.data; const now = d?.total ?? {}; const prev = d?.prev ?? {}; const o = d?.orders ?? {}; const was = d?.orders_prev ?? {};
  const share = (a, b) => (b > 0 ? Math.round((a / b) * 1000) / 10 : null); const pct = (x) => (x == null ? '—' : `${num(x)}%`);
  const names = Object.fromEntries([...(d?.shops ?? []).map((x) => [`s${x.id}`, x.name]), ...(d?.products ?? []).map((x) => [`p${x.id}`, x.name])]); const [why, setWhy] = useState(false);
  const best = (key, id) => (d?.cells ?? []).filter((c) => c[key] === id && c[m] > 0).sort((a, b) => b[m] - a[m])[0];
  const pick = (icon, on, label, onPress, clear) => <Row icon={icon} tone={on ? 'ok' : undefined} label={label} onPress={onPress} badge={on ? <Pressable onPress={clear} hitSlop={12} accessibilityLabel="Filtrni olib tashlash"><Icon n="x" size={20} color={C.muted} /></Pressable> : null} />;
  const T = { sale: ['savdo', 'Eng yaxshi sotayotgan'], qty: ['soni', "Ko'p sotgan"], returns: ['qaytarish', "Ko'p qaytargan"], orders: ['buyurtmalar', "Ko'p buyurtma yozgan"] }[m];
  return (
    <Screen title="Hisobotlar">
      <Chips options={[['d', 'Bugun'], ['y', 'Kecha'], ['w', 'Shu hafta'], ['m', 'Shu oy'], ['c', 'Davr']]} value={k} onChange={setK} />
      {k === 'c' ? <Period from={own[0]} to={own[1]} onChange={(a, b) => setOwn([a, b])} /> : null}
      {pick('user-circle', !!agentId, agentId ? raw(people.find((x) => x.id === agentId)?.name ?? '…') : 'Hamma agentlar', () => chooseAgent(people, (x) => { setAgent(x); setShop(null); }), () => setAgent(null))}
      {pick('building-store', !!shopId, shopId ? raw(shops.find((x) => x.id === shopId)?.name ?? '…') : "Hamma do'konlar", () => chooseShop(shops.filter((x) => !agentId || x.agent_id === agentId), setShop), () => setShop(null))}
      {pick('milk', !!pid, pid ? raw(names[`p${pid}`] ?? '…') : 'Hamma mahsulotlar', () => choose({ title: 'Mahsulotni tanlang', items: (d?.products ?? []).map((x) => ({ key: x.id, label: x.name, icon: 'milk' })), fn: setPid, empty: "Bu davrda mahsulot yo'q" }), () => setPid(null))}
      {r.old ? <Warn icon="wifi-off" text={OLD} /> : null}{r.err ? <Warn tone="err" text={r.err} /> : null}
      <Grid>
        {['sale', 'qty', 'returns'].map((x) => <Stat key={x} label={{ sale: 'Savdo hajmi', qty: 'Sotilgan soni', returns: 'Qaytarish' }[x]} value={d ? show(x, now[x]) : '…'} now={now[x] ?? 0} prev={prev[x] ?? 0} was={p.was} bad={x === 'returns'} on={m === x} onPress={() => setM(x)} />)}
        <Stat label="Qaytarish foizi" value={pct(share(now.returns, now.sale))} was="savdodan" />
        <Stat label="Buyurtmalar summasi" value={d ? som(o.sum) : '…'} now={o.sum ?? 0} prev={was.sum ?? 0} was={`${num(o.total ?? 0)} ta · ${p.was}`} on={m === 'orders'} onPress={() => setM('orders')} />
        {!pid ? <Stat label="Tashriflar" value={d ? num(now.visits) : '…'} now={now.visits ?? 0} prev={prev.visits ?? 0} was={p.was} /> : null}
      </Grid>
      {d ? <>
        <View style={[box, { padding: 12, gap: 8 }]}>
          <Tx bold="800" size={16}>Buyurtmalar natijasi</Tx>
          {[['Savdoga aylangan', 'sold', C.ok], ['Tasdiqlangan', 'confirmed', C.accent], ['Tasdiqlanmagan', 'unconfirmed', C.warn], ['Bekor qilingan', 'cancelled', C.err]].map(([l, key, color]) => { const x = key === 'cancelled' && d.reasons?.length > 0; const bar = <Share label={l} n={`${num(o[key])} ta`} v={share(o[key], o.total)} color={color} icon={x ? (why ? 'chevron-up' : 'chevron-down') : null} />; return x ? (
            <View key={key} style={{ gap: 8 }}>
              <Pressable onPress={() => setWhy(!why)} accessibilityRole="button" accessibilityLabel="Bekor qilish sabablari" accessibilityState={{ expanded: why }} style={({ pressed }) => (pressed ? { opacity: 0.6 } : null)}>{bar}</Pressable>
              {why ? <View style={{ gap: 6, padding: 10, borderRadius: 10, backgroundColor: C.errSoft }}><Tx size={13} bold="700">Sabablari</Tx>{d.reasons.map((w) => <View key={w.reason} style={{ flexDirection: 'row', gap: 8 }}><Tx bold="800" size={14} style={{ minWidth: 54 }}>{pct(share(w.n, o.cancelled))}</Tx><Tx size={14} style={{ flex: 1 }}>{raw(w.reason)}</Tx><Muted>{`${num(w.n)} ta`}</Muted></View>)}</View> : null}
            </View>) : <View key={key}>{bar}</View>; })}
          <Muted>{`Jami ${num(o.total)} ta buyurtmadan. Tasdiqlanganlarning bir qismi keyin savdoga aylanadi yoki bekor bo'ladi, shuning uchun foizlar yig'indisi 100 emas.`}</Muted>
          <View style={{ height: 1, backgroundColor: C.line }} />
          <Share label="Kutilgan tashriflar" n={`${num(d.expected?.done)} / ${num(d.expected?.total)} ta`} v={share(d.expected?.done, d.expected?.total)} color={C.ok} />
          <Muted>Tasdiqlanib, agentga yuklangan buyurtmalarning nechtasiga tashrif amalga oshgani.</Muted>
        </View>
        <View style={[box, { padding: 12, gap: 4 }]}>
          <Tx bold="800" size={16}>{`O'sish: ${T[0]}`}</Tx>
          {d.growth.map((g, i) => (
            <View key={g.key} style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 8, borderTopWidth: i ? 1 : 0, borderTopColor: C.line }}>
              <View style={{ flex: 1 }}><Tx bold="700">{GROW[g.key][0]}</Tx><Muted>{GROW[g.key][1]}</Muted></View>
              <View style={{ alignItems: 'flex-end' }}><Tx bold="800" grow={0.6}>{show(m, g.now[m])}</Tx><Tx size={13} color={C.muted} grow={0.4}>{show(m, g.prev[m])}</Tx></View>
              <View style={{ minWidth: 78, alignItems: 'flex-end' }}><Delta now={g.now[m]} prev={g.prev[m]} bad={m === 'returns'} /></View>
            </View>
          ))}
        </View>
        <Columns days={d.days} m={m} from={d.from} to={d.to} />
        {!pid ? <Rank key={`p${m}${shopId}${agentId}`} m={m} rows={d.products} title={{ sale: 'Eng yaxshi sotilayotgan mahsulotlar', qty: "Ko'p sotilgan mahsulotlar", returns: "Ko'p qaytgan mahsulotlar", orders: "Ko'p buyurtma qilingan mahsulotlar" }[m]} empty="Bu davrda savdo yo'q" note={(x) => { const c = !shopId && best('product', x.id); return c ? `Birinchi: ${raw(names[`s${c.shop}`])}, ${show(m, c[m])}` : null; }} onPick={(x) => setPid(x.id)} /> : null}
        {!agentId && d.agents ? <Rank key={`a${m}`} m={m} rows={d.agents} title={`${T[1]} agentlar`} empty="Bu davrda savdo yo'q" note={() => null} onPick={(x) => setAgent(x.id)} /> : null}
        {!shopId ? <Rank key={`s${m}${pid}${agentId}`} m={m} rows={d.shops} title={{ sale: "Yaxshi olayotgan do'konlar", qty: "Ko'p mahsulot olgan do'konlar", returns: "Ko'p qaytargan do'konlar", orders: "Ko'p buyurtma bergan do'konlar" }[m]} empty="Bu davrda savdo yo'q" note={(x) => { const c = !pid && best('shop', x.id); return c ? `Birinchi: ${raw(names[`p${c.product}`])}, ${show(m, c[m])}` : null; }} onPick={(x) => setShop(x.id)} /> : null}
        {shopId ? <Row icon="building-store" label="Do'kon kartasini ochish" onPress={() => nav.go('shop', { shopId })} /> : null}
        {agentId ? <Row icon="user-circle" label="Agent kartasini ochish" onPress={() => nav.go('agent', { agentId })} /> : null}
      </> : r.busy ? <Muted>Yuklanmoqda…</Muted> : null}
    </Screen>
  );
}

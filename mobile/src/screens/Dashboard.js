import { useMemo, useState } from 'react';
import { Pressable, RefreshControl, ScrollView, Text, View } from 'react-native';
import * as api from '../api';
import { CalendarModal, Chip, Err, Header, addDays, fmtDT, fmtDay, fmtMoney, todayLocal, useLoad, READABLE } from '../components';
import { C, fmtQty, s } from '../ui';

// Dashboard (rahbar): Ishlab chiqarish, Omborlar, Savdo, Foyda va zarar, Balans. Every figure
// opens into what it is made of, level by level (by product, by person, by stage...), down
// to the single records. The server sends the records; the screens here group them.

const som = (n) => `${fmtMoney(n)} so'm`;
const signed = (n) => (n < 0 ? `−${fmtMoney(-n)}` : fmtMoney(n));
const tone = (n) => (n > 0.004 ? C.ok : n < -0.004 ? C.err : C.text);
const sum = (rows, k) => rows.reduce((a, r) => a + (Number(r[k]) || 0), 0);
// quantities of one unit add up; mixed units are named by count
function qtyText(rows) {
  const units = [...new Set(rows.map((r) => r.unit || ''))];
  if (units.length === 1) return `${fmtQty(Math.round(sum(rows, 'qty') * 1000) / 1000)} ${units[0]}`.trim();
  return units.map((u) => `${fmtQty(Math.round(sum(rows.filter((r) => (r.unit || '') === u), 'qty') * 1000) / 1000)} ${u}`.trim()).join(' · ');
}

// ---------------------------------------------------------------- measures (what a group shows)
const M = {
  qtyCost: (rows) => ({ main: som(sum(rows, 'cost')), sub: qtyText(rows) }),
  cost: (rows) => ({ main: som(sum(rows, 'cost')), sub: `${rows.length} ta yozuv` }),
  amount: (rows) => ({ main: `${signed(sum(rows, 'amount'))} so'm`, sub: `${rows.length} ta yozuv` }),
  signedAmount: (rows) => { const a = sum(rows, 'amount'); return { main: `${signed(a)} so'm`, sub: `${rows.length} ta yozuv`, color: tone(a) }; },
  sales: (rows) => {
    const p = sum(rows, 'profit');
    return { main: som(sum(rows, 'sum')), sub: `${qtyText(rows)} · tannarx ${fmtMoney(sum(rows, 'cost'))} · foyda ${signed(p)}`, color: undefined };
  },
  returns: (rows) => ({ main: som(sum(rows, 'sum')), sub: `${qtyText(rows)} · foydadan ayrildi ${fmtMoney(sum(rows, 'profit'))}` }),
  net: (rows) => {
    const p = sum(rows, 'profit');
    return { main: som(sum(rows, 'sum')), sub: `${qtyText(rows)} · ${p >= 0 ? 'foyda' : 'zarar'} ${fmtMoney(Math.abs(p))}`, color: undefined };
  },
  profit: (rows) => { const p = sum(rows, 'profit'); return { main: `${signed(p)} so'm`, sub: `savdo ${fmtMoney(sum(rows, 'sum'))} · tannarx ${fmtMoney(sum(rows, 'cost'))}`, color: tone(p) }; },
  balance: (rows) => ({ main: som(sum(rows, 'balance')), sub: `${rows.length} ta` }),
};

// ---------------------------------------------------------------- the drill-down
// dims: the ways to group (the person picks one at each level among those not used yet);
// with none left, the records themselves.
function Drill({ view, onOpen }) {
  const { rows, measure, row, empty } = view;
  const dims = (view.dims ?? []).filter((x) => !x.only || x.only(rows));
  const [dim, setDim] = useState(0);
  const d = dims[Math.min(dim, dims.length - 1)];
  const groups = useMemo(() => {
    if (!d) return [];
    const m = new Map();
    for (const r of rows) { const k = d.key(r) ?? '—'; m.set(k, [...(m.get(k) ?? []), r]); }
    const by = (list) => Math.abs(sum(list, view.sortKey ?? 'cost'));
    return [...m.entries()].map(([label, list]) => ({ label, list, m: measure(list) })).sort((a, b) => by(b.list) - by(a.list));
  }, [rows, d, measure, view.sortKey]);
  const total = measure(rows);
  return (
    <ScrollView contentContainerStyle={{ padding: 12, gap: 10, ...READABLE }}>
      <View style={[s.card, { gap: 2 }]}>
        <Text style={s.label}>Jami</Text>
        <Text style={{ fontSize: 24, fontWeight: '800', color: total.color ?? C.text }}>{total.main}</Text>
        {!!total.sub && <Text style={s.muted}>{total.sub}</Text>}
      </View>
      {dims.length > 1 && (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
          <Text style={s.muted}>Bo'yicha:</Text>
          {dims.map((x, i) => <Chip key={x.name} label={x.name} on={x === d} onPress={() => setDim(i)} />)}
        </View>
      )}
      {!rows.length && <Text style={[s.muted, { padding: 8 }]}>{empty ?? "Bu davrda yo'q"}</Text>}
      {d ? groups.map((g) => (
        <Line key={String(g.label)} title={String(g.label)} sub={g.m.sub} value={g.m.main} color={g.m.color} count={g.list.length}
          onPress={() => onOpen({ ...view, title: String(g.label), rows: g.list, dims: view.dims.filter((x) => x !== d) })} />
      )) : rows.map((r, i) => <Record key={i} {...row(r)} />)}
    </ScrollView>
  );
}

function Line({ title, sub, value, color, onPress, count }) {
  return (
    <Pressable onPress={onPress} disabled={!onPress} style={({ pressed }) => [s.card, { flexDirection: 'row', alignItems: 'center', gap: 10 }, pressed && { opacity: 0.6 }]}>
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={[s.text, { fontWeight: '700' }]} numberOfLines={2}>{title}</Text>
        {!!sub && <Text style={s.muted} numberOfLines={2}>{sub}</Text>}
      </View>
      <View style={{ alignItems: 'flex-end', gap: 2 }}>
        <Text style={[s.text, { fontWeight: '800', color: color ?? C.text }]}>{value}</Text>
        {count != null && <Text style={[s.muted, { fontSize: 12 }]}>{count} ta ›</Text>}
      </View>
      {onPress && count == null && <Text style={{ fontSize: 22, color: C.muted }}>›</Text>}
    </Pressable>
  );
}
function Record({ title, sub, value, value2, color }) {
  return (
    <View style={[s.card, { flexDirection: 'row', gap: 10, paddingVertical: 10 }]}>
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={[s.text, { fontWeight: '600' }]}>{title}</Text>
        {!!sub && <Text style={s.muted}>{sub}</Text>}
      </View>
      <View style={{ alignItems: 'flex-end', gap: 2 }}>
        <Text style={[s.text, { fontWeight: '700', color: color ?? C.text }]}>{value}</Text>
        {!!value2 && <Text style={s.muted}>{value2}</Text>}
      </View>
    </View>
  );
}

// ---------------------------------------------------------------- views of each figure
const D = (name, key) => ({ name, key });
const when = (r) => [fmtDT(r.at), r.doc].filter(Boolean).join(' · ');
const qtyRow = (title) => (r) => ({ title: title(r), sub: [when(r), r.who !== '—' ? r.who : null].filter(Boolean).join(' · '), value: `${fmtQty(r.qty)} ${r.unit ?? ''}`, value2: som(r.cost) });
const saleRow = (r) => ({ title: `${r.t === 'return' ? `Qaytarish (${r.kind_label})` : 'Sotuv'} · ${r.product}`, sub: `${when(r)} · ${r.customer} · ${r.seller}${r.note ? ` · Izoh: ${r.note}` : ''}`,
  value: `${r.qty < 0 || r.t === 'return' ? '−' : ''}${fmtQty(Math.abs(r.qty))} ${r.unit ?? ''} × ${fmtMoney(r.price)}`, value2: `${signed(r.sum)} so'm · tannarx ${signed(r.cost)}` });
// "Agent harajati" opens by its types (fuel, oil change...)
const PART = { ...D('Turi', (r) => r.part), only: (rows) => rows.length > 0 && rows.every((r) => r.part) };
const pnlRow = (r) => ({ title: r.part ?? r.line, sub: [when(r), r.note, r.who !== '—' ? r.who : null].filter(Boolean).join(' · '), value: `${signed(r.amount)} so'm`, color: r.amount < 0 ? C.err : undefined });

const V = {
  milk: (d) => ({ title: 'Sarflangan sut', rows: d.milk.rows, measure: M.qtyCost, dims: [D('Sut', (r) => r.product), D('Nima uchun', (r) => r.made), D('Kim', (r) => r.who)], row: qtyRow((r) => `${r.product} → ${r.made}`) }),
  made: (d) => ({ title: 'Tayyorlangan mahsulot', rows: d.made.rows, measure: M.qtyCost, dims: [D('Mahsulot', (r) => r.product), D('Qanday', (r) => r.how), D('Kim', (r) => r.who)], row: qtyRow((r) => `${r.product} · ${r.how}`) }),
  losses: (d) => ({ title: "Yo'qotish", rows: d.losses.rows, measure: M.amount, sortKey: 'amount',
    dims: [D("Yo'qotish turi", (r) => r.type), D('Bosqich', (r) => r.stage), D('Kim qildi', (r) => r.who), D('Kim hisobiga', (r) => r.payer)],
    row: (r) => ({ title: r.what, sub: `${when(r)} · ${r.type} · ${r.stage} · qildi: ${r.who} · hisobiga: ${r.payer}`, value: `${signed(r.amount)} so'm` }) }),
  raw: (d) => ({ title: 'Sarflangan xomashyo', rows: d.raw.rows, measure: M.qtyCost, dims: [D('Xomashyo', (r) => r.product), D('Qaysi quyma', (r) => r.made), D('Kim', (r) => r.who)], row: qtyRow((r) => `${r.product} → ${r.made}`) }),
  packs: (d) => ({ title: 'Sarflangan idish va etiketka', rows: d.packs.rows, measure: M.qtyCost, dims: [D('Turi', (r) => r.type), D('Idish / etiketka', (r) => r.product), D('Qaysi mahsulot uchun', (r) => r.made)], row: qtyRow((r) => `${r.product} → ${r.made}`) }),

  sale: (d) => ({ title: 'Savdo', rows: d.lines.filter((x) => x.t === 'sale'), measure: M.sales, sortKey: 'sum', dims: [D('Mahsulot', (r) => r.product), D('Mijoz', (r) => r.customer), D('Sotuvchi', (r) => r.seller)], row: saleRow }),
  returns: (d) => ({ title: 'Qaytarish', rows: d.lines.filter((x) => x.t === 'return'), measure: M.returns, sortKey: 'sum', dims: [D('Turi', (r) => r.kind_label), D('Mahsulot', (r) => r.product), D('Mijoz', (r) => r.customer)], row: saleRow }),
  // net: a return counts against its sale (10 sold, 3 back → 7)
  net: (d, title = 'Sof savdo', measure = M.net) => ({ title, measure, sortKey: 'sum',
    rows: d.lines.map((x) => (x.t === 'return' ? { ...x, qty: -x.qty, sum: -x.sum, cost: -x.cost, profit: -x.profit } : x)),
    dims: [D('Mahsulot', (r) => r.product), D('Mijoz', (r) => r.customer), D('Sotuvchi', (r) => r.seller)], row: saleRow }),

  bucket: (p, k) => ({ title: p.labels[k], rows: p.rows.filter((r) => r.bucket === k), measure: M.amount, sortKey: 'amount', dims: [D('Qator', (r) => r.line), PART, D('Kim', (r) => r.who)], row: pnlRow }),
  gross: (p) => ({ title: 'Yalpi foyda', measure: M.signedAmount, sortKey: 'amount',
    rows: p.rows.filter((r) => r.bucket === 'revenue' || r.bucket === 'cogs').map((r) => (r.bucket === 'cogs' ? { ...r, amount: -r.amount } : r)), dims: [D('Qator', (r) => r.line)], row: pnlRow }),
  netProfit: (p) => ({ title: 'Sof foyda', measure: M.signedAmount, sortKey: 'amount',
    rows: p.rows.map((r) => (['revenue', 'other_income'].includes(r.bucket) ? r : { ...r, amount: -r.amount })), dims: [D("Bo'lim", (r) => p.labels[r.bucket]), D('Qator', (r) => r.line), PART], row: pnlRow }),

  parties: (title, rows) => ({ title, rows, measure: M.balance, sortKey: 'balance', dims: [D('Turi', (r) => r.group)], row: (r) => ({ title: r.name, sub: r.group, value: som(r.balance) }) }),
  cash: (b) => ({ title: 'Kassa', rows: b.cashboxes, measure: M.balance, sortKey: 'balance', dims: [], row: (r) => ({ title: r.name, value: som(r.balance) }) }),
};

// ---------------------------------------------------------------- a warehouse / stage now
function Warehouse({ w }) {
  return (
    <ScrollView contentContainerStyle={{ padding: 12, gap: 10, ...READABLE }}>
      <View style={[s.card, { gap: 2 }]}>
        <Text style={s.label}>Hozir turibdi (tannarxda)</Text>
        <Text style={{ fontSize: 24, fontWeight: '800', color: C.text }}>{som(w.cost)}</Text>
        <Text style={s.muted}>{w.count} xil mahsulot</Text>
      </View>
      {!!w.process.length && <Text style={[s.text, { fontWeight: '800' }]}>Jarayonda</Text>}
      {w.process.map((x, i) => <Record key={`p${i}`} title={x.what} sub={`${x.who} · ${fmtDT(x.at)} dan`} value="" />)}
      {!!w.madeToday.length && <Text style={[s.text, { fontWeight: '800' }]}>Bugun qilindi</Text>}
      {w.madeToday.map((x, i) => <Record key={`m${i}`} title={x.product} sub={`${fmtDT(x.at)} · ${x.doc} · ${x.who}`} value={`${fmtQty(x.qty)} ${x.unit ?? ''}`} value2={som(x.cost)} />)}
      <Text style={[s.text, { fontWeight: '800' }]}>Qoldiq</Text>
      {!w.rows.length && <Text style={s.muted}>Bo'sh</Text>}
      {w.rows.map((x) => <Record key={x.product_id} title={x.product} value={`${fmtQty(x.qty)} ${x.unit ?? ''}`} value2={som(x.cost)} color={x.qty < 0 ? C.err : undefined} />)}
    </ScrollView>
  );
}
function Warehouses({ list, onOpen }) {
  return list.map((w) => (
    <Line key={w.id} title={w.name} sub={[w.stage ? 'Bosqich' : null, `${w.count} xil`, w.process.length ? `jarayonda ${w.process.length}` : null].filter(Boolean).join(' · ')}
      value={som(w.cost)} onPress={() => onOpen({ kind: 'wh', title: w.name, w })} />
  ));
}

// ---------------------------------------------------------------- the main page
function Block({ no, title, children, right }) {
  return (
    <View style={[s.card, { gap: 8 }]}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <Text style={[s.h2, { flex: 1, fontWeight: '800' }]}>{no}. {title}</Text>
        {!!right && <Text style={[s.text, { fontWeight: '800' }]}>{right}</Text>}
      </View>
      {children}
    </View>
  );
}
function Fig({ label, value, sub, color, onPress, strong }) {
  return (
    <Pressable onPress={onPress} disabled={!onPress} style={({ pressed }) => [{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 9, borderTopWidth: 1, borderColor: C.line }, pressed && { opacity: 0.6 }]}>
      <View style={{ flex: 1, gap: 1 }}>
        <Text style={[s.text, strong && { fontWeight: '800' }]}>{label}</Text>
        {!!sub && <Text style={[s.muted, { fontSize: 13 }]}>{sub}</Text>}
      </View>
      <Text style={[s.text, { fontWeight: strong ? '800' : '700', color: color ?? C.text }]}>{value}</Text>
      {onPress && <Text style={{ fontSize: 20, color: C.muted }}>›</Text>}
    </Pressable>
  );
}
const get = (block, from, to) => api.erp('GET', `/dash/${block}${from ? `?from=${from}&to=${to}` : ''}`);

export default function Dashboard() {
  const today = todayLocal();
  const [from, setFrom] = useState(today);
  const [to, setTo] = useState(today);
  const [cal, setCal] = useState(false);
  const [stack, setStack] = useState([]);
  const prod = useLoad(() => get('production', from, to), [from, to]);
  const sales = useLoad(() => get('sales', from, to), [from, to]);
  const pnl = useLoad(() => get('pnl', from, to), [from, to]);
  const stock = useLoad(() => get('stock'), []);
  const bal = useLoad(() => get('balance'), []);
  const open = (v) => setStack((st) => [...st, v]);
  const back = () => setStack((st) => st.slice(0, -1));
  const reload = () => { prod.load(); sales.load(); pnl.load(); stock.load(); bal.load(); };

  const top = stack[stack.length - 1];
  if (top) {
    return (
      <View style={{ flex: 1 }}>
        <Header title={top.title} onBack={back} />
        {top.kind === 'wh' ? <Warehouse w={top.w} /> : top.kind === 'whs' ? (
          <ScrollView contentContainerStyle={{ padding: 12, gap: 10, ...READABLE }}><Warehouses list={top.list} onOpen={open} /></ScrollView>
        ) : <Drill key={stack.length} view={top} onOpen={open} />}
      </View>
    );
  }

  const single = from === to;
  const goDay = (n) => { const x = addDays(to, n); setFrom(x); setTo(x); };
  const period = single ? (from === today ? `Bugun, ${fmtDay(from)}` : fmtDay(from)) : `${fmtDay(from)} — ${fmtDay(to)}`;
  const p = prod.data; const sa = sales.data; const pl = pnl.data; const st = stock.data; const b = bal.data;
  const busy = prod.busy || sales.busy || pnl.busy || stock.busy || bal.busy;
  return (
    <ScrollView contentContainerStyle={{ padding: 12, gap: 12, ...READABLE }} refreshControl={<RefreshControl refreshing={busy} onRefresh={reload} />}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <Pressable style={[s.btnGhost, { paddingHorizontal: 16, opacity: single ? 1 : 0.3 }]} disabled={!single} onPress={() => goDay(-1)}><Text style={s.btnGhostText}>‹</Text></Pressable>
        <Pressable style={{ flex: 1 }} onPress={() => setCal(true)}><Text style={[s.h2, { textAlign: 'center' }]}>{period}</Text></Pressable>
        <Pressable style={[s.btnGhost, { paddingHorizontal: 16 }, (!single || to >= today) && { opacity: 0.3 }]} disabled={!single || to >= today} onPress={() => goDay(1)}><Text style={s.btnGhostText}>›</Text></Pressable>
      </View>
      <CalendarModal visible={cal} from={from} to={to} onClose={() => setCal(false)} onApply={({ from: f, to: t }) => { setFrom(f); setTo(t); }} />

      <Block no={1} title="Ishlab chiqarish">
        <Err err={prod.err} />
        {p && (
          <>
            <Fig label="Sarflangan sut" sub={qtyText(p.milk.rows) || '0 kg'} value={som(p.milk.cost)} onPress={() => open(V.milk(p))} />
            <Fig label="Tayyorlangan mahsulot" sub={p.made.rows.length ? `${qtyText(p.made.rows)} · tannarxda` : 'tannarxda'} value={som(p.made.cost)} onPress={() => open(V.made(p))} />
            <Fig label="Yo'qotish" sub="ishlab chiqarish va qayta ishlashda" value={som(p.losses.amount)} color={p.losses.amount > 0 ? C.err : undefined} onPress={() => open(V.losses(p))} />
            <Fig label="Sarflangan xomashyo" sub="quyma uchun (texnolog)" value={som(p.raw.cost)} onPress={() => open(V.raw(p))} />
            <Fig label="Sarflangan idish va etiketka" sub={p.packs.rows.length ? qtyText(p.packs.rows) : null} value={som(p.packs.cost)} onPress={() => open(V.packs(p))} />
          </>
        )}
      </Block>

      <Block no={2} title="Omborlar" right={st ? som(st.total) : null}>
        <Err err={stock.err} />
        {st && <Text style={s.muted}>Hozir, tannarxda — ketma-ket: omborlar, bosqichlar, tayyor mahsulot</Text>}
        {st && st.warehouses.map((w) => (
          <Fig key={w.id} label={w.name} sub={[w.stage ? 'Bosqich' : null, `${w.count} xil`, w.process.length ? `jarayonda ${w.process.length}` : null, w.madeToday.length ? `bugun ${w.madeToday.length} ish` : null].filter(Boolean).join(' · ')}
            value={som(w.cost)} onPress={() => open({ kind: 'wh', title: w.name, w })} />
        ))}
      </Block>

      <Block no={3} title="Savdo">
        <Err err={sales.err} />
        {sa && (
          <>
            <Fig label="Savdo" sub={`tannarxda ${fmtMoney(sa.sale.cost)} · foyda ${signed(sa.sale.profit)}`} value={som(sa.sale.sum)} onPress={() => open(V.sale(sa))} />
            <Fig label="Qaytarish" sub={`Toza ${fmtMoney(sa.returns.clean.sum)} · Muddati o'tgan ${fmtMoney(sa.returns.expired.sum)} · foydadan ayrildi ${fmtMoney(sa.returns.lost)}`} value={som(sa.returns.sum)} color={sa.returns.sum > 0 ? C.err : undefined} onPress={() => open(V.returns(sa))} />
            <Fig label="Sof savdo" sub={`${sa.net.profit >= 0 ? 'foyda' : 'zarar'} ${fmtMoney(Math.abs(sa.net.profit))}`} value={som(sa.net.sum)} onPress={() => open(V.net(sa))} />
            <Fig label="Yalpi foyda" sub="savdodan qaytarishlar ayrilgandan keyin" value={`${signed(sa.gross)} so'm`} color={tone(sa.gross)} strong onPress={() => open(V.net(sa, 'Yalpi foyda', M.profit))} />
          </>
        )}
      </Block>

      <Block no={4} title="Foyda va zarar">
        <Err err={pnl.err} />
        {pl && (
          <>
            <Fig label="Yalpi foyda" value={`${signed(pl.gross)} so'm`} color={tone(pl.gross)} onPress={() => open(V.gross(pl))} />
            <Fig label="Harajatlar" value={som(pl.buckets.expenses)} onPress={() => open(V.bucket(pl, 'expenses'))} />
            <Fig label="Yo'qotishlar" value={som(pl.buckets.losses)} onPress={() => open(V.bucket(pl, 'losses'))} />
            <Fig label="Hisobdan chiqarishlar" value={som(pl.buckets.writeoffs)} onPress={() => open(V.bucket(pl, 'writeoffs'))} />
            <Fig label="Tannarx yo'qotilishi" value={`${signed(pl.buckets.costloss)} so'm`} onPress={() => open(V.bucket(pl, 'costloss'))} />
            {Math.abs(pl.buckets.other_income) >= 0.5 && <Fig label="Boshqa daromadlar" sub="jarimalar, ortiqcha, kirim turlari" value={som(pl.buckets.other_income)} onPress={() => open(V.bucket(pl, 'other_income'))} />}
            <Fig label="Sof foyda" value={`${signed(pl.net)} so'm`} color={tone(pl.net)} strong onPress={() => open(V.netProfit(pl))} />
          </>
        )}
      </Block>

      <Block no={5} title="Balans">
        <Err err={bal.err} />
        {b && (
          <>
            <Fig label="Mahsulotlar qoldig'i" sub="barcha omborlar va bosqichlar, tannarxda" value={som(b.stock)} onPress={() => open({ kind: 'whs', title: "Mahsulotlar qoldig'i", list: b.warehouses })} />
            <Fig label="Debitorka" sub="bizga qarzdorlar" value={som(b.receivable)} onPress={() => open(V.parties('Debitorka', b.debtors))} />
            <Fig label="Kassa" sub="agentlarnikisiz" value={som(b.cash)} onPress={() => open(V.cash(b))} />
            <Fig label="Kreditorka" sub="biz qarzdormiz" value={som(b.payable)} color={b.payable > 0 ? C.err : undefined} onPress={() => open(V.parties('Kreditorka', b.creditors))} />
            <Fig label="Umumiy balans" sub="qoldiq + debitorka + kassa − kreditorka" value={`${signed(b.total)} so'm`} color={tone(b.total)} strong />
          </>
        )}
      </Block>
    </ScrollView>
  );
}

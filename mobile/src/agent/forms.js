// Sale, return, order and payment: inside a visit (written into its draft) and on their own
// (sent as one action). Builder screens 12–15 and 16–19.
import { useMemo, useState } from 'react';
import { View } from 'react-native';
import { C } from '../ui';
import { draftKey, enqueue, newId, nextOrderOf, openVisits, priceOf, r2, saleMax, saveDraft, sumOf, useAgent } from './core';
import { Btn, Chips, DayBar, Field, Figure, Grid, HeadBtn, Icon, Muted, askReason, ProductInput, Row, Screen, Search, ShopPhoto, Title, Total, Warn, alertBox, ask, choose, toast, useNav } from './kit';
import { BLOCK_TEXT, blockingOrder, orderKey } from './orders';
import { addDays, byMine, dayName, dm, found, num, raw, settings, som, unitOf } from './t';

// { pid: qty } → lines with the price the agent sees now
const toLines = (q, shop) => Object.entries(q).filter(([, n]) => n > 0).map(([id, qty]) => ({ productId: Number(id), qty, price: priceOf(shop, id) ?? undefined }));
// with no shop chosen yet: only what the agent sells, at their standard prices
const anyShop = (st) => ({ prices: Object.fromEntries(st.std.map((p) => [p.id, p.standard])) });
// on sale to this shop now; a product taken off sale keeps its last price only for returns
const onSale = (shop, id) => shop?.prices?.[id] != null;
// the products side by side when the agent chose the tiles
const Goods = ({ children }) => (settings().view === 'grid' || (settings().view === 'cat' && settings().cat === 'tile') ? <Grid>{children}</Grid> : children);
const count = (q) => Object.values(q).reduce((a, n) => a + (Number(n) || 0), 0);
export const draftOf = (st, shopId, day) => st.drafts[draftKey(shopId, day)] ?? {};

export function pickShop(st, fn, { title = "Do'konni tanlang", only = () => true } = {}) {
  choose({ title, items: st.shops.filter(only).sort((a, b) => a.name.localeCompare(b.name)).map((s) => ({ key: s.id, label: s.name, sub: raw(s.address ?? s.region ?? ''), right: s.balance ? som(s.balance) : null, rightColor: s.balance > 0 ? C.err : '#0F7B4F', left: <ShopPhoto shop={s} size={40} /> })), fn, empty: "Do'kon yo'q" });
}
// the shop has an order on the route: the products are not shown, only the warning and its order
function Blocked({ title, shop, o, onPick }) {
  const nav = useNav();
  return (
    <Screen title={title}>
      <ShopRow shop={shop} onPick={onPick} />
      <Warn icon="route" text={BLOCK_TEXT} />
      <Btn kind="ghost" icon="eye" label="Ko'rish" onPress={() => nav.go('orderView', { okey: orderKey(o) })} />
    </Screen>
  );
}
function ShopRow({ shop, onPick }) {
  const st = useAgent();
  return <Row left={<ShopPhoto shop={shop} size={40} />} label={shop ? raw(shop.name) : "Do'konni tanlang"} sub={shop ? raw(shop.address ?? shop.region ?? '') : null} right={shop?.balance ? som(shop.balance) : null} rightColor={shop?.balance > 0 ? C.err : '#0F7B4F'} onPress={() => pickShop(st, onPick)} />;
}

// ---------------------------------------------------------------- sale
export function VisitSale({ shopId, day }) {
  const st = useAgent(); const nav = useNav();
  const shop = st.shop(shopId); const d = draftOf(st, shopId, day);
  const order = shop?.orders.find((o) => o.delivery_date === day && ['loaded', 'new'].includes(o.status));
  const ordered = useMemo(() => Object.fromEntries((order?.lines ?? []).map((l) => [l.product_id, l.qty])), [order]);
  const max = (id) => Math.max(0, saleMax(st, order, Number(id)));
  // the storekeeper changed what the agent wrote (konstruktor 13)
  const wrote = (id) => order?.changes?.find((c) => String(c.product_id) === String(id))?.was ?? null;
  const [q, setQ] = useState(() => d.sale ?? Object.fromEntries(Object.entries(ordered).map(([id, n]) => [id, Math.min(n, max(id))])));
  const ids = byMine([...new Set([...Object.keys(ordered), ...Object.keys(q)])], (id) => id);
  const more = byMine(st.products).filter((p) => !ids.includes(String(p.id)) && (st.free[p.id] ?? 0) > 0 && onSale(shop, p.id));
  const save = () => {
    const bad = Object.entries(q).find(([id, n]) => n > max(id) + 0.0005);
    if (bad) { alertBox('Mashinada yetarli emas', `${raw(st.product[bad[0]]?.name)}: ko'pi bilan ${num(max(bad[0]))}`); return; }
    saveDraft(draftKey(shopId, day), { sale: Object.fromEntries(Object.entries(q).filter(([, n]) => n > 0)), saleDone: true });
    toast('Sotuv yozildi'); nav.back();
  };
  return (
    <Screen title="Sotuv" foot={<Btn label="Saqlash" icon="check" onPress={save} />}>
      {order?.status === 'new' ? <Warn text="Bu buyurtma hali mashinaga yuklanmagan. Faqat bo'sh mahsulot sotiladi." /> : null}
      <Title>{ids.length ? 'Bugungi buyurtma' : "Buyurtmada mahsulot yo'q"}</Title>
      <Goods>{ids.map((id) => {
        const p = st.product[id] ?? { id, name: order?.lines.find((l) => String(l.product_id) === id)?.product ?? `#${id}` };
        return <ProductInput view={settings().view} price={priceOf(shop, id)} ordered={ordered[id] ?? null} key={id} product={p} value={q[id] ?? null} max={max(id)} strike={!q[id]} onChange={(n) => setQ({ ...q, [id]: n ?? 0 })}
          sub={`${ordered[id] ? `Buyurtma ${num(ordered[id])}${wrote(id) != null ? ` (siz ${num(wrote(id))} yozgansiz)` : ''} · ` : ''}bo'sh ${num(st.free[id] ?? 0)} ${unitOf(p.unit)} · ${som(priceOf(shop, id))}`} />;
      })}</Goods>
      <Btn kind="ghost" icon="plus" label="Mahsulot qo'shish" onPress={() => choose({ title: "Mashinadagi bo'sh mahsulot", empty: "Bo'sh mahsulot yo'q", fn: (id) => setQ({ ...q, [id]: 0 }),
        items: more.map((p) => ({ key: p.id, label: p.name, icon: 'milk', sub: `Bo'sh ${num(st.free[p.id])} ${unitOf(p.unit)} · ${som(priceOf(shop, p.id))}` })) })} />
      <Total label="Jami sotuv" qty={count(q)} sum={sumOf(toLines(q, shop))} />
    </Screen>
  );
}
export function Sale({ shopId }) {
  const st = useAgent(); const nav = useNav();
  const [sid, setSid] = useState(shopId ?? null); const [find, setFind] = useState(''); const [q, setQ] = useState({});
  const shop = sid == null ? null : st.shop(sid);
  const at = shop ?? anyShop(st);
  const all = st.products.filter((p) => (st.stock[p.id] ?? 0) > 0 && onSale(at, p.id));
  const list = settings().prod ? byMine(all) : all.sort((a, b) => Number((st.free[b.id] ?? 0) > 0) - Number((st.free[a.id] ?? 0) > 0));
  const save = () => {
    if (!shop) { toast("Do'konni tanlang"); return; }
    const lines = toLines(q, shop); if (!lines.length) { toast('Mahsulot va miqdor kiriting'); return; }
    const bad = lines.find((l) => l.qty > (st.free[l.productId] ?? 0) + 0.0005);
    if (bad) { alertBox("Bo'sh mahsulot yetarli emas", `${raw(st.product[bad.productId]?.name)}: ko'pi bilan ${num(st.free[bad.productId] ?? 0)}`); return; }
    const go = () => { enqueue({ kind: 'action', title: 'Sotuv', sum: sumOf(lines), method: 'POST', path: '/actions', body: { kind: 'sale', customerId: shop.id, lines } }); toast('Sotuv yozildi'); nav.back(); };
    // konstruktor 16: the shop has an order on the route — a reminder, it does not stop the sale
    if (blockingOrder(st, shop.id)) { ask({ title: 'Eslatma', text: "Siz marshrutdan tashqari sotuv amalga oshirdingiz, bu mahsulotlarni qaytarish imkoniyati bo'lmaydi", opts: [{ t: 'Mayli', kind: 'main', fn: go }, { t: 'Orqaga' }] }); return; }
    go();
  };
  return (
    <Screen title="Sotuv" foot={<><Total label="Jami sotuv" qty={count(q)} sum={sumOf(toLines(q, at))} /><Btn label="Sotish" icon="check" onPress={save} /></>}>
      <ShopRow shop={shop} onPick={setSid} />
      {list.length > 7 ? <Search value={find} onChange={setFind} placeholder="Mahsulot qidirish" /> : null}
      {!list.length ? <Warn text="Mashinada mahsulot yo'q" icon="truck" /> : null}
      <Goods>{list.filter((p) => found(p.name, find)).map((p) => <ProductInput view={settings().view} price={priceOf(at, p.id)} key={p.id} product={p} value={q[p.id] ?? null} max={st.free[p.id] ?? 0} onChange={(n) => setQ({ ...q, [p.id]: n })}
        sub={`Bo'sh ${num(st.free[p.id] ?? 0)} ${unitOf(p.unit)} · ${som(priceOf(at, p.id))}`} />)}</Goods>
    </Screen>
  );
}

// ---------------------------------------------------------------- return
export function VisitReturn({ shopId, day }) {
  const st = useAgent(); const nav = useNav();
  const shop = st.shop(shopId); const d = draftOf(st, shopId, day);
  const [q, setQ] = useState(() => d.ret ?? {});
  const last = shop?.last_sale ?? {};
  // the limit switched off: anything on sale, in any quantity; on: only the last visit's goods, up to what was sold
  const list = byMine(st.noLimit ? st.products.filter((p) => priceOf(shop, p.id) != null || last[p.id]) : Object.keys(last).map((id) => st.product[id] ?? { id, name: `#${id}` }));
  const [find, setFind] = useState('');
  const save = () => { saveDraft(draftKey(shopId, day), { ret: Object.fromEntries(Object.entries(q).filter(([, n]) => n > 0)), retDone: true }); toast(count(q) ? 'Qaytarish yozildi' : "Qaytarish yo'q deb yozildi"); nav.back(); };
  return (
    <Screen title="Qaytarish" foot={<><Total icon="receipt-refund" label="Jami qaytarish" qty={count(q)} sum={sumOf(toLines(q, shop))} /><Btn label="Saqlash" icon="check" onPress={save} /></>}>
      <Title>Muddati o'tgan qaytarish</Title>
      {st.noLimit && list.length ? <Muted>Qaytarish limiti o'chiq: istagan mahsulotni istagan miqdorda yozasiz.</Muted> : null}
      {list.length > 7 ? <Search value={find} onChange={setFind} placeholder="Mahsulot qidirish" /> : null}
      {!list.length ? <Muted>O'tgan tashrifda sotuv bo'lmagan, shuning uchun qaytarib olinadigan mahsulot yo'q. Saqlashni bossangiz, qaytarish yo'q deb yoziladi.</Muted> : null}
      <Goods>{list.filter((p) => found(p.name, find)).map((p) => <ProductInput view={settings().view} price={priceOf(shop, p.id)} key={p.id} product={p} value={q[p.id] ?? null} hint={last[p.id]?.qty} max={st.noLimit ? undefined : last[p.id]?.qty ?? 0} onChange={(n) => setQ({ ...q, [p.id]: n })}
        sub={`${last[p.id] ? `O'tgan safar ${num(last[p.id].qty)} ${unitOf(p.unit)} · ` : ''}${som(priceOf(shop, p.id))}`} />)}</Goods>
    </Screen>
  );
}
export function Return({ shopId }) {
  const st = useAgent(); const nav = useNav();
  const [sid, setSid] = useState(shopId ?? null); const [find, setFind] = useState(''); const [q, setQ] = useState({});
  const shop = sid == null ? null : st.shop(sid);
  const open = shop ? openVisits(st, shop.id)[0] : null;
  const blk = open ? null : blockingOrder(st, shop?.id);
  if (blk) return <Blocked title="Qaytarish" shop={shop} o={blk} onPick={setSid} />;
  const save = () => {
    if (!shop) { toast("Do'konni tanlang"); return; }
    if (open) { toast('Qaytarishni ochiq tashrifda qiling'); return; }
    const lines = toLines(q, shop); if (!lines.length) { toast('Mahsulot va miqdor kiriting'); return; }
    enqueue({ kind: 'action', title: 'Qaytarish', sum: sumOf(lines), method: 'POST', path: '/actions', body: { kind: 'return', customerId: shop.id, lines } });
    toast('Qaytarish yozildi'); nav.back();
  };
  const at = shop ?? anyShop(st); const list = byMine(st.products.filter((p) => priceOf(at, p.id) != null));
  return (
    <Screen title="Qaytarish" foot={<><Total icon="receipt-refund" label="Jami qaytarish" qty={count(q)} sum={sumOf(toLines(q, at))} /><Btn label="Qaytarib olish" icon="check" disabled={!!open} onPress={save} /></>}>
      <ShopRow shop={shop} onPick={setSid} />
      {open ? <Warn text={`Bu do'konda ochiq tashrif bor (${dm(open.day)}). Qaytarishni shu tashrifda qiling.`} onPress={() => nav.go('visit', { shopId: shop.id, day: open.day })} /> : <>
        {list.length > 7 ? <Search value={find} onChange={setFind} placeholder="Mahsulot qidirish" /> : null}
        <Goods>{list.filter((p) => found(p.name, find)).map((p) => <ProductInput view={settings().view} price={priceOf(at, p.id)} key={p.id} product={p} value={q[p.id] ?? null} onChange={(n) => setQ({ ...q, [p.id]: n })} sub={som(priceOf(at, p.id))} />)}</Goods>
      </>}
    </Screen>
  );
}

// ---------------------------------------------------------------- order
const fromLines = (o) => Object.fromEntries((o?.lines ?? []).map((l) => [l.product_id, l.qty]));
// The days an order may be moved to: later than the standard day with order_date, earlier (from
// tomorrow on) with order_early; `keep` is the date an order being changed already has.
function orderDays(st, std, keep) {
  const lo = st.perms.order_early ? [addDays(st.today, 1), std].sort()[0] : std;
  return { min: keep ? [keep, lo].sort()[0] : lo, max: st.perms.order_date ? undefined : keep ? [keep, std].sort()[1] : std,
    may: !!(st.perms.order_date || st.perms.order_early), ok: (d) => d === keep || (d >= lo && (st.perms.order_date || d <= std)) };
}
// The suggestion (switched on in the panel): pale numbers; the agent's permissions may forbid less
// or more than it. Returns what is wrong with the order, or null.
const suggestWrong = (st, shop, q) => {
  const { suggest_min: lo, suggest_max: hi } = st.perms; if (!shop?.suggested || (!lo && !hi)) return null;
  for (const [id, s] of Object.entries(shop.suggested)) {
    if (!onSale(shop, id)) continue;
    const n = q[id] ?? 0; const say = (w) => `${raw(st.product[id]?.name)}: tavsiya ${num(s)}, undan ${w} yozib bo'lmaydi`;
    if (lo && n < s - 0.0005) return say('kam');
    if (hi && n > s + 0.0005) return say("ko'p");
  }
  return null;
};
function OrderForm({ shop, head, day, setDay, min, max, canMove, q, setQ, label, save, copy, title, disabled, btn = 'Buyurtmani saqlash', only, right }) {
  const st = useAgent(); const [find, setFind] = useState(''); const [cat, setCat] = useState('');
  const at = shop ?? anyShop(st);
  // only: the order's own products (konstruktor 38), others are added one by one
  const [extra, setExtra] = useState([]);
  const all = byMine(st.products.filter((p) => onSale(at, p.id) || q[p.id]));
  const list = only ? all.filter((p) => q[p.id] != null || only.includes(p.id) || extra.includes(p.id)) : all;
  const add = () => choose({ title: "Mahsulot qo'shish", items: all.filter((p) => !list.includes(p)).map((p) => ({ key: p.id, label: raw(p.name), icon: 'milk' })), fn: (k) => setExtra([...extra, k]) });
  // konstruktor 14.3 Turkum: the products' own categories (from the panel's product card)
  const cats = [...new Set(list.map((p) => st.product[p.id]?.category ?? p.category).filter(Boolean))].sort();
  const sug = !disabled && shop?.suggested ? shop.suggested : null; const some = !!sug && list.some((p) => sug[p.id] != null);
  const go = () => { const bad = sug && suggestWrong(st, shop, q); if (bad) alertBox('Buyurtma tavsiyaga mos emas', bad); else save(); };
  return (
    <Screen title={title} right={right} foot={<><Total icon="checklist" label={label} qty={count(q)} sum={sumOf(toLines(q, at))} /><Btn label={btn} icon="check" disabled={disabled} onPress={go} /></>}>
      {head}
      <DayBar value={day} min={min} max={max} locked={!canMove} title="Yetkazish sanasi" onChange={setDay} />
      {copy}
      {some ? <>
        <Btn kind="ghost" icon="wand" label="Tavsiyani qo'yish" onPress={() => setQ({ ...q, ...Object.fromEntries(list.filter((p) => sug[p.id] != null).map((p) => [p.id, sug[p.id]])) })} />
        <Muted>{`Xira raqam: tavsiya. Yozganingiz yashil bo'lsa tavsiyadek, ko'k bo'lsa ko'p, to'q sariq bo'lsa kam.${st.perms.suggest_min || st.perms.suggest_max ? ` Tavsiyadan ${st.perms.suggest_min && st.perms.suggest_max ? "kam ham, ko'p ham" : st.perms.suggest_min ? 'kam' : "ko'p"} yozib bo'lmaydi.` : ''}`}</Muted>
      </> : null}
      {list.length > 7 ? <Search value={find} onChange={setFind} placeholder="Mahsulot qidirish" /> : null}
      {cats.length > 1 ? <Chips options={[['', 'Hammasi'], ...cats.map((c) => [c, raw(c)])]} value={cat} onChange={setCat} /> : null}
      {only && !disabled ? <Btn kind="ghost" icon="plus" label="Mahsulot qo'shish" onPress={add} /> : null}
      <Goods>{list.filter((p) => found(p.name, find) && (!cat || (st.product[p.id]?.category ?? p.category) === cat)).map((p) => <ProductInput view={settings().view} price={priceOf(at, p.id)} key={p.id} product={p} value={q[p.id] ?? null} suggest={sug?.[p.id]} disabled={disabled} onChange={(n) => setQ({ ...q, [p.id]: n })} sub={priceOf(at, p.id) == null ? null : som(priceOf(at, p.id))} />)}</Goods>
    </Screen>
  );
}
export function VisitOrder({ shopId, day }) {
  const st = useAgent(); const nav = useNav();
  const shop = st.shop(shopId); const d = draftOf(st, shopId, day); const key = draftKey(shopId, day);
  const days = st.settings.next_order_days ?? 3;
  const std = [addDays(day, days), addDays(st.today, 1)].sort().pop();
  const ready = nextOrderOf(shop, day); const can = orderDays(st, std);
  const [when, setWhen] = useState(() => d.order?.day ?? ready?.delivery_date ?? std);
  const [q, setQ] = useState(() => d.order?.q ?? fromLines(ready));
  const today = shop?.orders.find((o) => o.delivery_date === day);
  const closed = !!ready && (!!ready.confirmed || !!ready.locked || !st.perms.order_edit);
  // Ishni to'xtatish (konstruktor 14): no next order, the leader is asked when the visit is sent
  const stopIt = () => askReason("Ishni to'xtatish", "Siz bu do'kon bilan ishni to'xtatyapsiz, iltimos sababni tanlang", (st.stops.reasons ?? []).filter((r) => r !== 'Boshqa'), (why) => {
    saveDraft(key, { stop: why, order: null }); toast("Ish to'xtatildi: tashrifni buyurtmasiz yakunlash mumkin"); nav.back();
  });
  const menu = <HeadBtn icon="dots-vertical" label="Menyu" onPress={() => choose({ title: 'Buyurtma', items: d.stop ? [{ key: 'undo', label: "To'xtatishni bekor qilish", icon: 'x' }] : [{ key: 'stop', label: "Ishni to'xtatish", icon: 'ban' }],
    fn: (k) => (k === 'stop' ? stopIt() : (saveDraft(key, { stop: null }), toast("To'xtatish bekor qilindi: keyingi buyurtmani yozing"))) })} />;
  if (d.stop) return (
    <Screen title="Buyurtma" right={menu}>
      <Warn tone="err" icon="ban" text={`Ish to'xtatildi: ${raw(d.stop)}`} />
      <Muted>Keyingi buyurtma yozilmaydi, tashrif buyurtmasiz yakunlanadi. Tashrif yuborilganda rahbarga tasdiqqa boradi. Bekor qilish uchun tepadagi uch nuqta.</Muted>
    </Screen>
  );
  const save = () => {
    if (!count(q)) { toast('Kamida bitta mahsulot va miqdor kiriting'); return; }
    saveDraft(key, { order: { uuid: ready?.uuid ?? d.order?.uuid ?? newId(), day: when, sug: shop?.suggested ?? null, q: Object.fromEntries(Object.entries(q).filter(([, n]) => n > 0)) } });
    toast(`Buyurtma yozildi: ${dm(when)}`); nav.back();
  };
  return (
    <OrderForm title="Buyurtma" right={menu} shop={shop} day={when} setDay={setWhen} min={can.min} max={can.max} canMove={can.may && !closed} q={q} setQ={setQ} label="Keyingi buyurtma" save={save} disabled={closed}
      head={closed ? <Warn tone="ok" icon="check" text={`Keyingi buyurtma bor: ${dayName(ready.delivery_date)}. Uni endi o'zgartirib bo'lmaydi.`} /> : <Muted>Keyingi tashrif uchun buyurtma. Usiz tashrif yakunlanmaydi.</Muted>}
      copy={today && !closed ? <Btn kind="ghost" icon="copy" label="Bugungi buyurtmani qo'yish" onPress={() => setQ(fromLines(today))} /> : null} />
  );
}
export function Order({ shopId, order, fixed }) {
  const st = useAgent(); const nav = useNav();
  const [sid, setSid] = useState(shopId ?? null);
  const shop = sid == null ? null : st.shop(sid);
  const std = addDays(st.today, st.settings.next_order_days ?? 3); const can = orderDays(st, std, order?.delivery_date);
  const [day, setDay] = useState(order?.delivery_date ?? std);
  const cur = order ?? shop?.orders.find((o) => o.delivery_date === day && o.status === 'new') ?? null;
  const [mine, setMine] = useState(null); // typed by hand; else what the order of that day holds
  const q = mine ?? fromLines(cur);
  const closed = !!cur && (!!cur.confirmed || !!cur.locked || !st.perms.order_edit);
  const blk = order ? null : blockingOrder(st, shop?.id);
  if (blk) return <Blocked title="Buyurtma" shop={shop} o={blk} onPick={(id) => { setSid(id); setMine(null); }} />;
  const save = () => {
    if (!shop) { toast("Do'konni tanlang"); return; }
    const lines = toLines(q, shop); if (!lines.length) { toast('Mahsulot va miqdor kiriting'); return; }
    enqueue({ kind: 'order', title: 'Buyurtma', sum: sumOf(lines), method: 'PUT', path: '/orders', body: { uuid: cur?.uuid, customerId: shop.id, deliveryDate: day, lines: lines.map(({ price, ...l }) => ({ ...l, suggested: shop.suggested?.[l.productId] })) } });
    toast(fixed ? "Buyurtma o'zgartirildi" : `Buyurtma yozildi: ${dm(day)}`); nav.back();
  };
  return (
    <OrderForm title={order ? "Buyurtmani o'zgartirish" : 'Buyurtma'} btn={fixed ? 'Saqlash' : undefined} only={fixed ? (order?.lines ?? []).map((l) => l.product_id) : undefined} shop={shop} day={day} setDay={(d) => setDay(can.ok(d) ? d : std)} min={can.min} max={can.max} canMove={can.may && !closed && !fixed} q={q} setQ={setMine} label="Jami buyurtma" save={save} disabled={closed}
      head={<>
        {order ? <Row left={<ShopPhoto shop={shop} size={40} />} label={raw(shop?.name)} /> : <ShopRow shop={shop} onPick={(id) => { setSid(id); setMine(null); }} />}
        {cur ? <Warn icon="clock" text={closed ? (cur.confirmed ? 'Bu kungi buyurtma tasdiqlangan. Endi uni ombor yoki rahbar o\'zgartiradi.' : "Bu kungi buyurtmani o'zgartirish muddati o'tgan yoki ruxsat yo'q.") : `Shu kunga buyurtma bor, o'zgartiryapsiz${cur.lock_at ? `. ${dm(cur.lock_at.slice(0, 10))} soat ${cur.lock_at.slice(11, 16)} gacha mumkin` : ''}`} /> : null}
      </>} />
  );
}

// ---------------------------------------------------------------- payment
const WAY = [['cash', 'Naqd', 'cash'], ['card', 'Karta', 'credit-card'], ['bank', 'Bank', 'building-bank']];
function PayFields({ way, setWay, sum, setSum, note, setNote, fills }) {
  return <>
    <Chips options={WAY.map(([k, l]) => [k, l])} value={way} onChange={setWay} />
    <Muted>{way === 'cash' ? 'Naqd pul sizning kassangizga tushadi.' : "Pul to'g'ridan-to'g'ri kompaniyaga o'tadi. Rahbar pul tushganini tekshirib tasdiqlagach, do'kon qarzidan va sizning kompaniyaga qarzingizdan ayiriladi."}</Muted>
    <Field label="Summani yozing" icon={WAY.find((w) => w[0] === way)[2]} fmt="sum" value={sum} onChange={setSum} />
    <Field label="Izoh (majburiy emas)" icon="message" value={note} onChange={setNote} />
    {fills.filter(([, v]) => v > 0).map(([l, v]) => <Btn key={l} kind="ghost" label={`${l}: ${som(v)}`} onPress={() => setSum(Math.round(v))} />)}
  </>;
}
export function VisitPay({ shopId, day }) {
  const st = useAgent(); const nav = useNav();
  const shop = st.shop(shopId); const d = draftOf(st, shopId, day); const p = d.pay ?? {};
  const [way, setWay] = useState(p.card ? 'card' : p.bank ? 'bank' : 'cash'); const [sum, setSum] = useState(p.cash || p.card || p.bank || 0); const [note, setNote] = useState(p.note ?? '');
  const sale = sumOf(toLines(d.sale ?? {}, shop)); const ret = sumOf(toLines(d.ret ?? {}, shop));
  const debt = r2((shop?.balance ?? 0) + sale - ret);
  const save = () => { saveDraft(draftKey(shopId, day), { pay: sum > 0 ? { [way]: sum, note: note.trim() } : null, payDone: true }); toast(sum > 0 ? "To'lov yozildi" : "To'lov yo'q deb yozildi"); nav.back(); };
  return (
    <Screen title="To'lov" foot={<Btn label="Saqlash" icon="check" onPress={save} />}>
      <Grid><Figure label="Do'kon qarzi" value={som(debt)} color={debt > 0 ? C.err : undefined} /><Figure label="Bugungi sotuv" value={som(sale)} /></Grid>
      <PayFields {...{ way, setWay, sum, setSum, note, setNote }} fills={[['Butun qarz', debt], ['Bugungi sotuv', sale]]} />
    </Screen>
  );
}
export function Pay({ shopId }) {
  const st = useAgent(); const nav = useNav();
  const [sid, setSid] = useState(shopId ?? null); const [way, setWay] = useState('cash'); const [sum, setSum] = useState(0); const [note, setNote] = useState('');
  const shop = sid == null ? null : st.shop(sid);
  const save = () => {
    if (!shop) { toast("Do'konni tanlang"); return; }
    if (!(sum > 0)) { toast('Summani kiriting'); return; }
    enqueue({ kind: 'action', title: "To'lov", sum, method: 'POST', path: '/actions', body: { kind: 'payment', customerId: shop.id, payment: { [way]: sum }, note: note.trim() || undefined } });
    toast("To'lov yozildi"); nav.back();
  };
  return (
    <Screen title="To'lov" foot={<Btn label="To'lovni olish" icon="check" onPress={save} />}>
      <ShopRow shop={shop} onPick={setSid} />
      {shop ? <Figure wide label="Do'kon qarzi" value={som(shop.balance)} color={shop.balance > 0 ? C.err : undefined} /> : null}
      <PayFields {...{ way, setWay, sum, setSum, note, setNote }} fills={[['Butun qarz', shop?.balance ?? 0]]} />
    </Screen>
  );
}
export { count, toLines };
export const Empty = ({ icon, text }) => <View style={{ alignItems: 'center', padding: 30, gap: 10 }}><Icon n={icon} size={40} color="#A3A7BD" /><Muted style={{ textAlign: 'center' }}>{text}</Muted></View>;

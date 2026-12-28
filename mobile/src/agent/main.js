// The sections of the bottom bar and what belongs to them: Asosiy, Marshrut (and a visit),
// Do'konlar (and a shop's card), Savdo, Kassa, Profil, the vehicle's goods, loads.
import { useEffect, useState } from 'react';
import { Linking, Pressable, View } from 'react-native';
import { distanceM, fmtDistance, getOnce, openRoute, startLocation, useMyLocation } from '../geo';
import { C, onThemeChange } from '../ui';
import { draftKey, enqueue, markArrive, lateOf, nextOrderOf, openVisits, priceOf, r2, routeOf, saleMax, saveDraft, sumOf, useAgent } from './core';
import { ShopsFilterBtn, shopPass, shopsFilter, shopsFilterOn } from './inv';
import { Badge, Btn, DayBar, Figure, Grid, HeadBtn, Icon, Muted, Row, Screen, Search, ShopPhoto, Table, Tile, Title, Tx, Warn, ask, askReason, box, choose, toast, useNav } from './kit';
import { Empty, count, draftOf, toLines } from './forms';
import { dayName, dayOf, digits, dm, found, hm, num, raw, settings, som, unitOf } from './t';
import { appInfo, applyUpdate, onUpdate, updateReady } from './updates';
import { BLOCK_TEXT, allOrders, blockingOrder, moveOrders, orderKey, stateOf } from './orders';

export const call = (phone) => Linking.openURL(`tel:+${digits(phone).length === 9 ? '998' : ''}${digits(phone)}`).catch(() => toast("Qo'ng'iroq qilib bo'lmadi"));
const red = (n) => (n > 0 ? C.err : C.text);

// ---------------------------------------------------------------- Asosiy
export const TILES = [
  ['trade', 'Savdo qilish', 'shopping-cart'], ['shops', "Do'konlar", 'building-store'], ['car', 'Mashinadagi qoldiq', 'truck'],
  ['load', "Jo'natmani tasdiqlash", 'truck-delivery'], ['back', 'Omborga qaytarish', 'truck-return'], ['cash', 'Kassa topshirish', 'send'],
];
export const ordered = (list, mine) => (mine && mine.length === list.length && list.every((x) => mine.includes(x[0])) ? mine.map((k) => list.find((x) => x[0] === k)) : list);
const TABS = ['home', 'route', 'shops', 'trade', 'kassa', 'me'];
export function Home() {
  const st = useAgent(); const nav = useNav();
  const all = routeOf(st, st.today); const route = all.filter((x) => x.state !== 'waiting'); const unsure = all.length - route.length; const late = lateOf(st);
  const waiting = st.loads.filter((l) => l.status === 'sent').length;
  // the hooks come before the first-run screen: the first data must not change their order
  const [upd, setUpd] = useState(updateReady());
  useEffect(() => onUpdate(setUpd), []);
  if (!st.hasData) return <Screen title="Asosiy" back={false}><Empty icon="cloud-upload" text={st.net.online ? (st.net.error ?? "Ma'lumotlar yuklanmoqda…") : "Internet yo'q. Birinchi marta ochilganda internet kerak."} /></Screen>;
  const go = (k) => (TABS.includes(k) ? nav.tab(k) : nav.go(k));
  const me = appInfo(); const apk = me.on && st.app?.url && st.app.runtime !== me.runtime ? st.app : null;
  const bell = (
    <Pressable onPress={() => nav.go('inbox')} accessibilityLabel="Xabarlar" style={(p) => [{ width: 42, height: 42, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: C.accentSoft }, p.pressed && { opacity: 0.6 }]}>
      <Icon n="bell" color={C.accent} />
      {st.unread.length ? <View style={{ position: 'absolute', top: 3, right: 3, minWidth: 18, height: 18, borderRadius: 9, paddingHorizontal: 4, backgroundColor: C.err, alignItems: 'center', justifyContent: 'center' }}>
        <Tx size={11} bold="800" color="#fff" grow={0}>{st.unread.length > 99 ? '99+' : st.unread.length}</Tx></View> : null}
    </Pressable>
  );
  return (
    <Screen title="Asosiy" back={false} right={bell}>
      {apk ? <Warn tone="info" icon="download" text={`Ilovaning yangi versiyasi bor${apk.version ? ` (${apk.version})` : ''}. Yuklab olib o'rnating`} onPress={() => Linking.openURL(apk.url).catch(() => toast("Havolani ochib bo'lmadi"))} />
        : upd ? <Warn tone="ok" icon="refresh" text="Ilova yangilandi. Qo'llash uchun bosing" onPress={() => applyUpdate()} /> : null}
      {waiting ? <Warn icon="truck-delivery" text="Ombordan yangi yuklama keldi" onPress={() => nav.go('load')} /> : null}
      <Grid>
        <Figure label="Savdo, bugun" value={som(st.sale)} onPress={() => nav.go('report')} />
        <Figure label="Qaytarish, bugun" value={som(st.returnsSum)} onPress={() => nav.go('history', { day: st.today, kind: 'return' })} />
        <Figure label="Foyda, bugun" value={som(st.profit)} onPress={() => nav.go('report')} />
        <Figure label="Kassa" value={som(st.cash)} onPress={() => nav.tab('kassa')} />
        <Figure label="Do'konlar qarzi" value={som(st.shopsDebt)} onPress={() => nav.tab('shops')} />
        <Figure label={st.owe < 0 ? 'Balans (haqim)' : 'Balans (qarzim)'} value={som(Math.abs(st.owe))} onPress={() => nav.go('statement')} />
      </Grid>
      <Grid>{ordered(TILES, settings().tiles).map(([k, l, i]) => <Tile key={k} label={l} icon={i} badge={k === 'load' ? waiting || null : null} onPress={() => go(k)} />)}</Grid>
      <Row icon="route" label="Bugungi marshrut" sub={`${route.length ? `${route.length} ta do'kon · ${route.filter((x) => x.state !== 'open').length} tasi yopildi` : "Bugunga tashrif yo'q"}${unsure ? ` · ${unsure} ta tasdiqlanmagan` : ''}`} onPress={() => nav.tab('route')} />
      {late.length ? <Warn text={`Oldingi kundan ${late.length} ta tashrif ochiq`} onPress={() => nav.tab('route')} /> : null}
      <OrdersCard st={st} nav={nav} />
      <TasksCard st={st} nav={nav} />
    </Screen>
  );
}

// Asosiy → Vazifalarim, right after Buyurtmalar
function TasksCard({ st, nav }) {
  const open = st.tasks.filter((x) => x.state !== 'done'); const late = open.filter((x) => x.state === 'late').length; const next = open[0];
  if (!st.tasks.length) return null;
  return <Row icon="checklist" tone={late ? 'err' : open.length ? 'warn' : undefined} label={`Vazifalarim${open.length ? ` (${open.length})` : ''}`} sub={next ? `${raw(next.text)} · ${late ? `${late} tasining muddati o'tgan` : `muddati ${dm(next.due)}`}` : 'Hammasi bajarilgan'} onPress={() => nav.go('tasks')} />;
}

// Asosiy → Buyurtmalar (konstruktor 1.15): how many orders of mine are there and in which state
function OrdersCard({ st, nav }) {
  const list = allOrders(st).filter((o) => o.state !== 'cancelled' && o.state !== 'closed');
  const n = (k) => list.filter((o) => o.state === k).length;
  const sub = list.length ? [[n('new'), 'yangi'], [n('plan'), 'tasdiqlanmagan'], [n('confirmed'), 'tasdiqlangan']].filter(([x]) => x).map(([x, w]) => `${x} ${w}`).join(' · ') : "Hozircha buyurtma yo'q";
  return <Row icon="checklist" label={`Buyurtmalar${list.length ? ` (${list.length})` : ''}`} sub={`${sub}${list.length ? ` · ${som(sumOf(list.map((o) => ({ qty: 1, price: o.sum }))))} so'm` : ''}`} onPress={() => nav.go('orders')} />;
}

// ---------------------------------------------------------------- Marshrut
// Yangi: before ICHRT, the agent's; Rejada: after ICHRT, not confirmed; Kutilmoqda: confirmed, to visit
const STATE = { done: ['Yakunlandi', 'ok'], skipped: ['Borilmadi', 'err'], planned: ['Kutilmoqda', 'info'], open: ['Kutilmoqda', 'mute'], new: ['Yangi', 'info'], plan: ['Rejada', 'warn'], draft: ['Jarayonda', 'warn'] };
function Stop({ x, me, st, nav, sel, onSel, picking }) {
  const d = st.drafts[draftKey(x.shop.id, x.day)];
  const state = x.state === 'waiting' ? (stateOf(st, x.order) === 'new' ? 'new' : 'plan') : x.state === 'open' && d?.on ? 'draft' : x.state;
  const m = distanceM(me, x.shop);
  const open = () => (x.state === 'waiting' ? nav.go('orderView', { okey: orderKey(x.order) }) : nav.go('visit', { shopId: x.shop.id, day: x.day }));
  const can = state === 'new' && x.order?.id != null;
  return (
    <Pressable onPress={() => (picking ? (can ? onSel() : toast('Faqat Yangi buyurtmani tanlash mumkin')) : open())} onLongPress={() => (can ? onSel() : null)} delayLongPress={1000}
      style={({ pressed }) => [box, { padding: 10, gap: 12, flexDirection: 'row', alignItems: 'center' }, sel && { borderColor: C.accent, backgroundColor: C.accentSoft }, pressed && { opacity: 0.65 }]}>
      {picking ? <View style={{ width: 26, height: 26, borderRadius: 13, borderWidth: 2, borderColor: can ? C.accent : C.line, backgroundColor: sel ? C.accent : 'transparent', alignItems: 'center', justifyContent: 'center' }}>{sel ? <Icon n="check" size={16} color="#fff" /> : null}</View> : null}
      <ShopPhoto shop={x.shop} size={52} />
      <View style={{ flex: 1, gap: 2 }}>
        <Tx bold="700" size={16}>{raw(x.shop.name)}</Tx>
        {x.shop.address || x.shop.region ? <Muted>{raw(x.shop.address ?? x.shop.region)}</Muted> : null}
        <View style={{ flexDirection: 'row' }}><Badge text={STATE[state][0]} tone={STATE[state][1]} /></View>
      </View>
      <View style={{ alignItems: 'flex-end', gap: 2 }}>
        {m != null ? <Tx size={14} bold="700" color={C.accent} grow={0.5}>{fmtDistance(m)}</Tx> : null}
        {x.shop.balance ? <Tx size={13} color={red(x.shop.balance)} grow={0.5}>{som(x.shop.balance)}</Tx> : null}
      </View>
    </Pressable>
  );
}
export function Route({ day: first }) {
  const st = useAgent(); const nav = useNav(); const me = useMyLocation();
  const [day, setDay] = useState(first ?? st.today); const [q, setQ] = useState('');
  useEffect(() => { startLocation(); }, []);
  const d = day < st.today ? st.today : day;
  const marks = new Set(st.shops.flatMap((s) => s.orders.filter((o) => o.confirmed || o.status === 'new').map((o) => o.delivery_date)));
  // not visited yet first, then the not confirmed, then the closed; each by the distance from here
  const rank = (x) => ({ waiting: 1, done: 2, skipped: 2 })[x.state] ?? 0;
  const list = routeOf(st, d).filter((x) => found(`${x.shop.name} ${x.shop.address ?? ''}`, q))
    .map((x) => ({ ...x, m: distanceM(me, x.shop) ?? 1e12 })).sort((a, b) => rank(a) - rank(b) || a.m - b.m || a.shop.name.localeCompare(b.shop.name));
  const late = d === st.today ? lateOf(st) : [];
  // long press: picking Yangi orders to move them to another day together
  const [sel, setSel] = useState(null);
  const yangi = list.filter((x) => x.state === 'waiting' && x.order?.id != null && stateOf(st, x.order) === 'new');
  const flip = (x) => { const k = x.order.id; const s = new Set(sel ?? []); if (s.has(k)) s.delete(k); else s.add(k); setSel(s.size ? s : null); };
  useEffect(() => { setSel(null); }, [d]);
  return (
    <Screen title="Marshrut" back={false}>
      {sel ? <View style={{ gap: 8 }}>
        <Tx bold="700">{`${sel.size} ta tanlandi`}</Tx>
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <Btn kind="ghost" half label="Hammasini tanlash" onPress={() => setSel(new Set(yangi.map((x) => x.order.id)))} />
          <Btn kind="ghost" half label="Tanlovni bekor qilish" onPress={() => setSel(null)} />
        </View>
        <Btn icon="calendar" label="Boshqa kunga o'tkazish" onPress={() => moveOrders(st, allOrders(st).filter((o) => sel.has(o.id)), () => setSel(null))} />
      </View> : null}
      <DayBar value={d} min={st.today} marks={marks} onChange={setDay} title="Marshrut kuni" />
      {late.length ? <><Warn text="Oldingi kundan yopilmagan tashrif bor. Uni yakunlang yoki bekor qiling." />{late.map((x) => <View key={`l${x.shop.id}${x.day}`} style={{ gap: 4 }}><Muted>{dayName(x.day)}</Muted><Stop x={x} me={me} st={st} nav={nav} /></View>)}<Title>Bugun</Title></> : null}
      <Search value={q} onChange={setQ} placeholder="Do'kon qidirish" />
      {list.map((x) => <Stop key={x.shop.id} x={x} me={me} st={st} nav={nav} picking={!!sel} sel={!!sel && x.order?.id != null && sel.has(x.order.id)} onSel={() => flip(x)} />)}
      {!list.length ? <Empty icon="route" text={q ? 'Topilmadi' : "Bu kunga buyurtmalar yo'q"} /> : null}
    </Screen>
  );
}

// ---------------------------------------------------------------- a visit
export function wayTo(shop) {
  if (shop.lat == null) { toast("Do'kon joyi belgilanmagan"); return; }
  choose({ title: "Yo'l", items: [{ key: 'g', label: 'Google Maps', icon: 'navigation' }, { key: 'y', label: 'Yandex Maps', icon: 'navigation' }],
    fn: (k) => (k === 'g' ? openRoute(shop) : Linking.openURL(`https://yandex.com/maps/?rtext=~${shop.lat},${shop.lng}&rtt=auto`).catch(() => {})) });
}
export function Visit({ shopId, day }) {
  const st = useAgent(); const nav = useNav();
  const shop = st.shop(shopId);
  const stop = shop ? [...lateOf(st), ...routeOf(st, day)].find((x) => x.shop.id === shop.id && x.day === day && x.state !== 'waiting') : null;
  if (!shop || !stop) return <Screen title="Tashrif"><Empty icon="route" text="Bu tashrif endi ro'yxatda yo'q" /></Screen>;
  const key = draftKey(shopId, day); const d = draftOf(st, shopId, day);
  const open = stop.state === 'open'; const on = open && !!d.on;
  const rec = st.history.find((h) => h.kind === 'visit' && h.customer_id === shop.id && h.day === day && h.status !== 'cancelled');
  const docs = rec ? st.history.filter((h) => h.visitKey === rec.key) : [];
  const ret = toLines(d.ret ?? {}, shop); const sale = toLines(d.sale ?? {}, shop); const pay = d.pay ?? {};
  const paid = r2((pay.cash ?? 0) + (pay.card ?? 0) + (pay.bank ?? 0));
  const next = d.stop ? { stop: d.stop } : d.order ? { day: d.order.day } : nextOrderOf(shop, day) && { day: nextOrderOf(shop, day).delivery_date };
  const sums = open ? [shop.balance, sumOf(ret), sumOf(sale), paid] : [rec?.debt_before ?? null, rec?.returns_sum ?? 0, rec?.sale_sum ?? 0, rec?.paid ?? 0];
  const after = open ? r2(sums[0] - sums[1] + sums[2] - sums[3]) : rec?.debt_after ?? null;
  const guard = (screen) => () => {
    if (!open) { if (docs.length || rec) toast('Bu tashrif yopilgan'); else toast('Tashrif kuni hali kelmagan'); return; }
    if (!on && screen !== 'visitOrder') { toast('Avval "Keldim" ni bosing'); return; }
    nav.go(screen, { shopId, day });
  };
  const nextOrder = () => (d.stop ? undefined : d.order ? { uuid: d.order.uuid, deliveryDate: d.order.day, lines: Object.entries(d.order.q).map(([id, qty]) => ({ productId: Number(id), qty, price: priceOf(shop, id) ?? undefined, suggested: d.order.sug?.[id] })) } : undefined);
  const sentDay = day; // the visit belongs to the day of its order
  const push = (body, title, sum) => {
    enqueue({ kind: 'visit', title, sum, method: 'POST', path: '/visits', body: { customerId: shop.id, day: sentDay, nextOrder: nextOrder(), ...(d.stop ? { stop: { reason: d.stop } } : {}), ...body }, undo: { key, draft: d } });
    saveDraft(key, null);
  };
  const needNext = () => ask({ title: 'Keyingi buyurtma yozilmagan', text: "Keyingi tashrif uchun buyurtma yozilmasa, tashrifni yopib bo'lmaydi.", opts: [{ t: 'Buyurtma yozish', kind: 'main', fn: () => nav.go('visitOrder', { shopId, day }) }, { t: 'Yopish' }] });
  const finish = () => {
    if (!next) { needNext(); return; }
    const bad = sale.find((l) => l.qty > saleMax(st, stop.order, l.productId) + 0.0005);
    if (bad) { ask({ title: 'Mashinada yetarli emas', text: `${raw(st.product[bad.productId]?.name)}: ko'pi bilan ${num(Math.max(0, saleMax(st, stop.order, bad.productId)))}`, opts: [{ t: "Sotuvni ochish", kind: 'main', fn: () => nav.go('visitSale', { shopId, day }) }] }); return; }
    const miss = [!sale.length && 'sotuv', !ret.length && !d.retDone && 'qaytarish', !paid && !d.payDone && "to'lov"].filter(Boolean);
    // asked while the agent reads the question; whatever is known when they answer goes along
    let place = null; getOnce().then((p) => { place = p; }).catch(() => {});
    const send = () => { push({ ...(place ? { place } : {}), returns: ret, sale, payment: paid ? pay : undefined, confirmed: true }, 'Tashrif yakunlandi', sumOf(sale)); toast('Tashrif yakunlandi'); nav.back(); };
    ask({ title: 'Tashrif yakunlansinmi?', text: `${miss.length ? `Yozilmagan: ${miss.join(', ')}. ` : ''}Sotuv ${som(sumOf(sale))}, qaytarish ${som(sumOf(ret))}, to'lov ${som(paid)}. Keyingi balans: ${som(after)}. ${next.stop ? `Ish to'xtatiladi: ${next.stop} (rahbar tasdig'iga)` : `Keyingi tashrif: ${dm(next.day)}`}.`, opts: [{ t: 'Yakunlash', kind: 'main', fn: send }, { t: 'Davom etish' }] });
  };
  // the place is wished for, never needed: the visit starts at once whatever the phone answers
  const arrive = () => {
    saveDraft(key, { on: true, at: new Date().toISOString() }); toast('Tashrif boshlandi'); markArrive(shop.id, day);
    getOnce().then((p) => { if (p) markArrive(shop.id, day, p); }).catch(() => {});
  };
  const skip = () => {
    if (!next) { needNext(); return; }
    askReason('Nega borilmadi?', "Buyurtmadagi mahsulotlar mashinada bo'sh bo'lib qoladi.", st.skipReasons.filter((r) => r !== 'Boshqa'), (why) => { push({ skip: true, skipReason: why }, `Tashrif bo'lmadi: ${why}`, 0); toast('Tashrif bekor qilindi'); nav.back(); });
  };
  const mark = (done, v) => (done ? { tone: 'ok', right: v } : { right: v });
  const docOf = (k) => docs.find((x) => x.kind === k);
  const line = (k, label, icon, screen, done, sum) => {
    const doc = open ? null : docOf(k);
    return <Row icon={icon} label={label} {...mark(open ? done : !!doc, (open ? done : doc) ? som(open ? sum : doc.sum) : null)} onPress={doc ? () => nav.go('detail', { key: doc.key }) : guard(screen)} />;
  };
  return (
    <Screen rawTitle={shop.name} right={shop.phone ? <HeadBtn icon="phone" label="Qo'ng'iroq" onPress={() => call(shop.phone)} /> : null}
      foot={open ? (
        <>
          <View style={{ flexDirection: 'row', gap: 8 }}>
            {on ? <Btn kind="ghost" style={{ flex: 1 }} label="Qoralama" onPress={() => { toast('Qoralama saqlandi, hali hisobga yozilmadi'); nav.back(); }} /> : <Btn kind="red" style={{ flex: 1 }} label="Bekor qilish" onPress={skip} />}
            <Btn kind="ghost" style={{ flex: 0.8 }} icon="navigation" label="Yo'l" onPress={() => wayTo(shop)} />
            {on ? <Btn style={{ flex: 1.2 }} label="Yakunlash" onPress={finish} /> : <Btn style={{ flex: 1.2, backgroundColor: C.ok, borderColor: C.ok }} label="Keldim" onPress={arrive} />}
          </View>
          {on ? <Pressable onPress={skip} style={{ alignItems: 'center', padding: 4 }}><Tx color={C.err} bold="600" size={14}>Tashrifni bekor qilish</Tx></Pressable> : null}
        </>
      ) : null}>
      {day !== st.today ? <Warn icon="calendar" text={`Tashrif kuni: ${dayName(day)}`} tone={day < st.today ? 'warn' : 'info'} /> : null}
      {stop.state === 'skipped' ? <Warn tone="err" text={`Borilmadi: ${stop.reason ?? ''}`} /> : null}
      {stop.state === 'done' ? <Warn tone="ok" icon="check" text="Tashrif yakunlandi" onPress={rec ? () => nav.go('detail', { key: rec.key }) : undefined} /> : null}
      {line('return', 'Qaytarish', 'receipt-refund', 'visitReturn', !!d.retDone, sumOf(ret))}
      {line('sale', 'Sotuv', 'shopping-cart', 'visitSale', !!d.saleDone, sumOf(sale))}
      <Row icon={next?.stop ? 'ban' : 'checklist'} label={next?.stop ? `Buyurtma: ish to'xtatildi (${raw(next.stop)})` : 'Buyurtma'} {...mark(!!next, next?.day ? dm(next.day) : null)} onPress={guard('visitOrder')} />
      {line('payment', "To'lov", 'coin', 'visitPay', !!d.payDone, paid)}
      <View style={[box, { padding: 12, gap: 8 }]}>
        {[['Avvalgi balans', sums[0]], ['Qaytarish', -sums[1]], ['Sotuv', sums[2]], ["To'lov", -sums[3]], ['Keyingi balans', after]].map(([l, v], i) => (
          <View key={l} style={[{ flexDirection: 'row', gap: 8 }, i === 4 && { borderTopWidth: 1, borderTopColor: C.line, paddingTop: 8 }]}>
            <Tx style={{ flex: 1 }} color={i === 4 ? C.text : C.muted} bold={i === 4}>{l}</Tx><Tx bold="700" color={i === 4 ? red(v) : C.text}>{v == null ? '—' : som(v)}</Tx>
          </View>
        ))}
      </View>
      {stop.order && (open || stop.state === 'planned') ? <Table title="Buyurtma" head={['Mahsulot', 'Soni', 'Summa']} rows={stop.order.lines.map((l) => { const p = priceOf(shop, l.product_id); return [raw(st.product[l.product_id]?.name ?? l.product ?? ''), num(l.qty), p == null ? '—' : som(l.qty * p)]; })} /> : null}
    </Screen>
  );
}

// ---------------------------------------------------------------- Do'konlar
export function Shops() {
  const st = useAgent(); const nav = useNav();
  const [q, setQ] = useState(''); const [n, setN] = useState(40);
  const f = shopsFilter(); const debt = f.debt === 'debt';
  const list = st.shops.filter((s) => shopPass(f, s) && found(`${s.name} ${s.address ?? ''} ${s.owner ?? ''} ${digits(s.phone)}`, q)).sort((a, b) => (debt ? b.balance - a.balance : 0) || a.name.localeCompare(b.name));
  return (
    <Screen title="Do'konlar" back={false} right={<View style={{ flexDirection: 'row', gap: 8 }}><ShopsFilterBtn />{st.perms.shop_add ? <HeadBtn icon="plus" fill label="Yangi do'kon" onPress={() => nav.go('shopNew')} /> : null}</View>}>
      <Search value={q} onChange={setQ} placeholder="Do'kon qidirish" />
      {shopsFilterOn(f) ? <Muted>{`${debt ? 'Qarzdor' : 'Hammasi'} · ${f.inv === 'all' ? 'Inventar: hammasi' : f.inv === 'yes' ? 'Inventarli' : f.inv === 'no' ? 'Inventarsiz' : raw(st.inv.types.find((t) => String(t.id) === String(f.inv))?.name ?? '')} · ${list.length} ta`}</Muted> : null}
      {debt ? <Figure wide label="Jami qarz" value={som(list.reduce((a, s) => a + Math.max(0, s.balance), 0))} color={C.err} /> : null}
      {!shopsFilterOn(f) ? st.pending.filter((s) => found(s.name, q)).map((s) => <Row key={`p${s.id}`} icon={s.approval === 'rejected' ? 'x' : 'clock'} label={raw(s.name)} sub={s.approval === 'rejected' ? `Tasdiqlanmadi: ${raw(s.approval_note ?? '')}` : `Rahbar tasdig'ini kutmoqda${s.item ? ' · sinxronlanmagan' : ''}`} />) : null}
      {list.slice(0, n).map((s) => <Row key={s.id} left={<ShopPhoto shop={s} />} label={raw(s.name)} sub={[s.stopped_at ? "Ish to'xtatilgan" : null, raw(s.address ?? s.region ?? ''), s.inv_type ? raw(s.inv_type) : null].filter(Boolean).join(' · ')} right={som(s.balance)} rightColor={s.balance > 0 ? C.err : s.balance < 0 ? C.ok : C.muted} onPress={() => nav.go('shop', { shopId: s.id })} />)}
      {list.length > n ? <Btn kind="ghost" label={`Yana ${list.length - n} ta`} onPress={() => setN(n + 60)} /> : null}
      {!list.length ? <Empty icon="building-store" text={q || shopsFilterOn(f) ? 'Topilmadi' : "Sizga hali do'kon biriktirilmagan"} /> : null}
    </Screen>
  );
}
export function Shop({ shopId }) {
  const st = useAgent(); const nav = useNav(); const s = st.shop(shopId); const p = st.perms;
  if (!s) return <Screen title="Do'kon"><Empty icon="building-store" text="Bu do'kon ro'yxatda yo'q" /></Screen>;
  const open = openVisits(st, s.id)[0];
  const acts = [['sale', 'Sotuv', 'shopping-cart', 'main'], ['payment', "To'lov", 'cash', 'ghost', 'pay'], ['order', 'Buyurtma', 'checklist', 'ghost'], ['return', 'Qaytarish', 'receipt-refund', 'ghost']].filter(([k]) => p[k]);
  const next = nextOrderOf(s, st.today);
  return (
    <Screen rawTitle={s.name} right={s.phone ? <HeadBtn icon="phone" label="Qo'ng'iroq" onPress={() => call(s.phone)} /> : null}>
      <Figure wide label={s.balance < 0 ? "Do'konning haqi (oldindan to'lagan)" : "Do'kon qarzi"} value={som(Math.abs(s.balance))} color={s.balance > 0 ? C.err : undefined} onPress={() => nav.go('shopStatement', { shopId })} />
      {s.stopped_at ? <Warn tone="err" icon="ban" text={`Bu do'kon bilan ish to'xtatilgan${s.stop_reason ? `: ${raw(s.stop_reason)}` : ''}`} /> : null}
      {!s.stopped_at && st.stops.rows.some((r) => r.customer_id === s.id && r.status === 'waiting') ? <Warn icon="clock" text="Ishni to'xtatish rahbar tasdig'ini kutmoqda" /> : null}
      {open ? <Warn icon="route" text={`Ochiq tashrif bor: ${dayName(open.day)}`} onPress={() => nav.go('visit', { shopId: s.id, day: open.day })} /> : null}
      <Grid>{acts.map(([k, l, i, kind, go]) => <Btn key={k} half kind={kind} icon={i} label={l} onPress={() => {
        const blk = (k === 'order' || (k === 'return' && !open)) ? blockingOrder(st, s.id) : null;
        if (blk) { ask({ title: l, text: BLOCK_TEXT, opts: [{ t: "Ko'rish", kind: 'main', fn: () => nav.go('orderView', { okey: orderKey(blk) }) }, { t: 'Yopish' }] }); return; }
        nav.go(go ?? k, { shopId: s.id });
      }} />)}</Grid>
      {next ? <Row icon="calendar" label={`Keyingi buyurtma: ${dm(next.delivery_date)}`} sub={`${next.confirmed ? 'Tasdiqlangan' : 'Tasdiqlanmagan'} · ${som(sumOf(next.lines.map((l) => ({ qty: l.qty, price: priceOf(s, l.product_id) }))))} so'm`} onPress={() => nav.go('order', { shopId: s.id, order: next })} /> : null}
      <Row icon="tags" label="Shu do'kon narxlari" onPress={() => nav.go('shopPrices', { shopId: s.id })} />
      <Row icon="history" label="Savdo tarixi" onPress={() => nav.go('history', { shopId: s.id })} />
      <Row icon="file-invoice" label="Akt sverka" onPress={() => nav.go('shopStatement', { shopId: s.id })} />
      <Row icon="info-circle" label="Ma'lumotlar" onPress={() => nav.go('shopInfo', { shopId: s.id })} />
    </Screen>
  );
}

// ---------------------------------------------------------------- Savdo
export function Trade() {
  const st = useAgent(); const nav = useNav(); const p = st.perms;
  const acts = [['sale', 'Sotuv', 'shopping-cart', 'sale'], ['return', 'Qaytarish', 'receipt-refund', 'return'], ['order', 'Buyurtma', 'checklist', 'order'], ['payment', "To'lov", 'coin', 'pay']].filter(([k]) => p[k]);
  return (
    <Screen title="Savdo" back={false}>
      <Title>{acts.length ? 'Amalni tanlang' : 'Marshrutdan tashqari savdoga ruxsat berilmagan'}</Title>
      <Grid>{acts.map(([k, l, i, go]) => <Tile key={k} label={l} icon={i} onPress={() => nav.go(go)} />)}</Grid>
      <Row icon="history" label="Amallar tarixi" onPress={() => nav.go('history')} />
    </Screen>
  );
}

// ---------------------------------------------------------------- Mashinadagi qoldiq
const nameOf = (st, id) => raw(st.product[id]?.name ?? st.snap?.stock?.clean?.concat(st.snap.stock.expired ?? []).find((x) => String(x.product_id) === String(id))?.product ?? `#${id}`);
export function Car() {
  const st = useAgent(); const nav = useNav();
  const ids = Object.keys(st.stock).filter((id) => Math.abs(st.stock[id]) > 0.0005).sort((a, b) => nameOf(st, a).localeCompare(nameOf(st, b)));
  const exp = Object.keys(st.expired).filter((id) => st.expired[id] > 0.0005);
  const out = Object.values(st.out).some((x) => x > 0);
  const free = (id) => Math.max(0, st.stock[id] - (st.band[id] ?? 0));
  return (
    <Screen title="Mashinadagi qoldiq">
      <Grid><Figure label="Band qilingan" value={num(ids.reduce((a, id) => a + Math.min(st.band[id] ?? 0, st.stock[id]), 0))} /><Figure label="Yangi (bo'sh)" value={num(ids.reduce((a, id) => a + free(id), 0))} /></Grid>
      {out ? <Warn icon="truck-return" text="Omborga yuborilgan mahsulot hali qabul qilinmagan. U shu yerda ko'rinadi, lekin sotilmaydi." /> : null}
      <Table title="Mashinada" head={['Mahsulot', 'Band', 'Yangi', 'Jami']} empty="Mashinada mahsulot yo'q" rows={ids.map((id) => [nameOf(st, id), num(st.band[id] ?? 0), num(free(id)), num(st.stock[id])])} />
      <Table title="Do'konlardan qaytgan" head={['Mahsulot', "Muddati o'tgan"]} empty="Qaytgan mahsulot yo'q" rows={exp.map((id) => [nameOf(st, id), num(st.expired[id])])} />
      <Row icon="truck-delivery" label="Yuklamani qabul qilish" onPress={() => nav.go('load')} />
      <Figure wide icon="basket" label="Savat" value={`${num(st.crates)} ta`} />
      <Row icon="trash" label="Hisobdan chiqarish" sub="Shikastlangan, yo'qolgan yoki o'zim olgan mahsulot va savat" onPress={() => nav.go('writeoff')} />
    </Screen>
  );
}

// ---------------------------------------------------------------- Yuklama
const loadInfo = (l) => ({ title: 'Yuklama', value: som(l.sum1), label: 'Jami, 1-narxda', lines: l.lines.map((x) => ({ product: x.product, unit: x.unit, qty: x.qty, price: x.price1 ?? x.price ?? null })),
  rows: [['Raqami', `№${l.number}`], ['Yuborilgan', whenOf(l.created_at)], ['Holati', l.status === 'accepted' ? 'Qabul qilindi' : l.status === 'rejected' ? 'Rad etildi' : 'Bekor qilindi'], ['Savat', `${num(l.crates ?? 0)} ta`], l.reject_reason && ['Sababi', raw(l.reject_reason)]] });
export function Load() {
  const st = useAgent(); const nav = useNav();
  const list = st.loads.filter((l) => l.status === 'sent');
  const done = st.loads.filter((l) => l.status !== 'sent');
  const yes = (l) => { enqueue({ kind: 'loadOk', title: `Yuklama №${l.number} qabul qilindi`, sum: l.sum1, method: 'POST', path: `/loads/${l.id}/accept`, ref: { id: l.id } }); toast("Mahsulot mashinaga o'tdi"); };
  const no = (l) => askReason('Yuklama rad etilsinmi?', "Mahsulot omborda qoladi. Sababini yozing, omborchi ko'radi.", ["Soni to'g'ri kelmadi", 'Savat soni noto\'g\'ri', 'Mahsulot sifatsiz'], (why) => { enqueue({ kind: 'loadNo', title: `Yuklama №${l.number} rad etildi`, sum: l.sum1, method: 'POST', path: `/loads/${l.id}/reject`, body: { reason: why }, ref: { id: l.id } }); toast('Yuklama rad etildi'); });
  return (
    <Screen title="Yuklama">
      {list.map((l) => (
        <View key={l.id} style={{ gap: 8 }}>
          <Warn icon="truck-delivery" text="Ombordan yangi yuklama keldi" />
          <Table title={`Yuklama №${l.number}`} head={['Mahsulot', 'Band', 'Yangi', 'Jami']} rows={l.lines.map((x) => [raw(x.product), num(x.order_qty ?? 0), num(x.reserve_qty ?? 0), `${num(x.qty)}`])} />
          <Figure wide label="Jami, 1-narxda" value={som(l.sum1)} />
          <Figure wide icon="basket" label="Savat" value={`${num(l.crates ?? 0)} ta`} />
          <View style={{ flexDirection: 'row', gap: 8 }}><Btn kind="red" style={{ flex: 1 }} label="Rad etish" onPress={() => no(l)} /><Btn style={{ flex: 1.3 }} icon="check" label="Qabul qilish" onPress={() => ask({ title: 'Yuklama qabul qilinsinmi?', text: `Jami ${num(l.total)} ta mahsulot va ${num(l.crates ?? 0)} ta savat sizning hisobingizga o'tadi.`, opts: [{ t: 'Qabul qilish', kind: 'main', fn: () => yes(l) }, { t: 'Yopish' }] })} /></View>
        </View>
      ))}
      {!list.length ? <Empty icon="check" text="Kutayotgan yuklama yo'q" /> : null}
      {done.length ? <Table title="Bugungi yuklamalar" head={['Yuklama', '1-narxda', 'Holati']} onRow={(i) => nav.go('info', loadInfo(done[i]))} rows={done.map((l) => [{ t: `№${l.number}`, sub: `${num(l.total)} ta · ${num(l.crates ?? 0)} savat` }, som(l.sum1), l.status === 'accepted' ? { t: 'Qabul qilindi', color: C.ok } : { t: l.status === 'rejected' ? 'Rad etildi' : 'Bekor qilindi', color: C.err }])} /> : null}
    </Screen>
  );
}

// ---------------------------------------------------------------- Kassa
export const HAND = { sent: ['Kutilmoqda', C.warn], accepted: ['Qabul qilindi', C.ok], rejected: ['Rad etildi', C.err], cancelled: ['Bekor qilindi', C.muted] };
onThemeChange(() => { HAND.sent[1] = C.warn; HAND.accepted[1] = C.ok; HAND.rejected[1] = C.err; HAND.cancelled[1] = C.muted; });
const whenOf = (v) => { const iso = v && !/[TZ]/.test(v) ? `${v.replace(' ', 'T')}Z` : v; return iso ? `${dm(dayOf(Date.parse(iso)))}, ${hm(iso)}` : null; };
export { whenOf };
const atOf = (x) => x.at ?? (x.created_at ? `${x.created_at.replace(' ', 'T')}Z` : null);
const isToday = (st, iso) => iso && new Date(Date.parse(iso) + 5 * 3600e3).toISOString().slice(0, 10) === st.today;
export function Kassa() {
  const st = useAgent(); const nav = useNav();
  const moves = [
    ...st.history.filter((h) => h.kind === 'payment' && h.status !== 'cancelled' && h.payment?.cash > 0 && h.day === st.today).map((h) => ({ at: h.at, t: raw(h.shop), sub: "to'lov", sum: h.payment.cash, key: h.key })),
    ...st.handovers.filter((h) => h.status !== 'rejected' && h.status !== 'cancelled' && isToday(st, atOf(h))).map((h) => ({ at: atOf(h), t: 'Kassa topshirish', sub: h.status === 'sent' ? 'kutilmoqda' : 'qabul qilindi', sum: -h.amount })),
    ...st.expenses.filter((h) => h.status !== 'rejected' && h.status !== 'cancelled' && isToday(st, atOf(h))).map((h) => ({ at: atOf(h), t: raw(h.type), sub: h.status === 'sent' ? 'xarajat, kutilmoqda' : 'xarajat', sum: -h.amount })),
    ...st.takes.filter((h) => h.status === 'done' && h.day === st.today).map((h) => ({ at: atOf(h), t: 'Foyda olish', sub: h.note ? raw(h.note) : "o'z foydam", sum: -h.amount, go: 'profit' })),
  ].sort((a, b) => b.at.localeCompare(a.at));
  return (
    <Screen title="Kassa" back={false}>
      <Figure wide label="Kassada naqd" value={som(st.cash)} unit="so'm" />
      {st.held > 0 ? <Muted>{`Shundan ${som(st.held)} so'm topshirildi yoki xarajat qilindi, rahbar qabul qilishi kutilmoqda.`}</Muted> : null}
      {st.perms.payment ? <Btn icon="cash" label="Do'kondan to'lov olish" onPress={() => nav.go('pay')} /> : null}
      <Btn kind="ghost" icon="send" label="Kassa topshirish" onPress={() => nav.go('cash')} />
      {st.perms.expense ? <Btn kind="ghost" icon="gas-station" label="Xarajat yozish" onPress={() => nav.go('expense')} /> : null}
      {st.perms.profit_take ? <Btn kind="ghost" icon="coin" label="Foydani olish" onPress={() => nav.go('profit')} /> : null}
      <Table title="Bugungi harakatlar" head={['Nima', 'Summa', 'Vaqt']} empty="Bugun harakat yo'q" onRow={(i) => (moves[i].go ? nav.go(moves[i].go) : moves[i].key && nav.go('detail', { key: moves[i].key }))}
        rows={moves.map((m) => [{ t: m.t, sub: m.sub }, { t: `${m.sum > 0 ? '+' : ''}${som(m.sum)}`, color: m.sum > 0 ? C.ok : C.text }, hm(m.at)])} />
    </Screen>
  );
}

// ---------------------------------------------------------------- Profil
export function Me() {
  const st = useAgent(); const nav = useNav();
  const n = st.unsent.length; const wait = st.loads.filter((l) => l.status === 'sent').length;
  const rows = [['load', "Jo'natmani tasdiqlash", 'truck-delivery', wait ? <Badge text={`${wait} ta`} tone="warn" /> : null], ['back', 'Omborga qaytarish', 'truck-return'], ['cash', 'Kassa topshirish', 'send'], ['statement', 'Akt sverka', 'file-invoice'], ['prices', 'Narxlar', 'tags'], ['report', 'Hisobotlar', 'chart-bar'], ['writeoff', 'Hisobdan chiqarish', 'trash'], ['orders', 'Buyurtmalar', 'checklist'],
    ['sync', 'Sinxronlash', 'cloud-upload', n ? <Badge text={`${n} ta`} tone={st.bad ? 'err' : 'warn'} /> : null]];
  return (
    <Screen title="Profil" back={false} right={<HeadBtn icon="settings" label="Sozlama" onPress={() => nav.go('settings')} />}>
      <Figure wide label={st.owe < 0 ? 'Kompaniya mendan qarz' : 'Kompaniyaga qarzim'} value={som(Math.abs(st.owe))} unit="so'm" onPress={() => nav.go('statement')} />
      {rows.map(([go, l, i, b]) => <Row key={l} icon={i} label={l} badge={b} onPress={() => nav.go(go)} />)}
    </Screen>
  );
}
export { atOf, nameOf, unitOf, count, Icon };

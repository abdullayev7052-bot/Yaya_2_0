import { useEffect, useState } from 'react';
import { Pressable, RefreshControl, ScrollView, Text, View, useWindowDimensions } from 'react-native';
import * as api from '../api';
import { DragTabs, Header, Logo, useInnerHeaderOpen } from '../components';
import Collector from './Collector';
import Profile from './Profile';
import { MyPayments, ShiftDetail, Shifts, Today } from './Office';
import Dashboard from './Dashboard';
import { PaymentForm, SupplierCard } from './Supplier';
import { InventoryForm, Stock, StockForm, canStock } from './Stock';
import { MultiNew, MultiTask } from './Pour';
import { CloseShift, MoveScreen, NewTask, Production, TaskScreen, ToSaleForm, KeepForm, canProduce, loadPrepMine } from './Production';
import { BatchAccept, BatchStep } from './Batch';
import { AgentOrder, AgentShop, AgentShops, AgentWriteoff, canAgent } from './Agent';
import { LoadingDay, LoadingSheet, ReturnSheet, ReturnsDay, canLoad, canReturns } from './Loading';
import { OrderConfirm, canConfirm } from './OrderConfirm';
import { Pos, canPos, canPosHistory } from './Pos';
import { ProdJournal, StockDocs, canDocs, canProdJournal, canReceived } from './Journal';
import { PosHistory } from './PosHistory';
import { Customers } from './Customers';
import { Oxliq, canOxliq, loadOxliqPlaces } from './Oxliq';
import { Reprocess, canReprocess, loadReprocessStages } from './Reprocess';
import { Cash, TxDetail, TxForm, canCash, loadCash } from './Cash';
import { Balances, CashDay, canBalances, canCashDay } from './Balances';
import { AgentCash, AgentLog, canAgentCash, canAgentLog } from './AgentWork';
import { AgentMoney, canAgentMoney } from './AgentMoney';
import { OrderTotals, canOrderTotals } from './OrderTotals';
import { WriteoffForm } from './Writeoff';
import { ExpireForm } from './Expire';
import { Icon, QuickPanel } from '../QuickPanel';
import { ICONS } from '../icons';
import * as store from '../db';
import { AlertBanner } from '../AlertBanner';
import { OutboxBadge } from '../Outbox';
import { C, s } from '../ui';

// One app for all staff (redesign 2026-12-04, variant C "Bugungi ishlar"). Three tabs at
// the bottom: Bugun (the work waiting for me today), Bo'limlar (the sections my
// permissions open, numbered as in the permission list) and Profil. What a person may
// do depends only on their permissions; the screens themselves did not change.
// A milk collector's "Bugun" is their shift screen, exactly as before.
const AGENT_APP = process.env.EXPO_PUBLIC_APP === 'agent';
const SECTIONS = [
  // the owner's overview: production, warehouses, sales, profit and loss, balance (8.4)
  { key: 'dash', no: 0, name: 'Dashboard', sub: 'ishlab chiqarish, savdo, foyda, balans', screens: [['dashboard', 'Dashboard', () => api.can('reports.dashboard'), 'rahbar uchun umumiy holat']] },
  { key: 'milk', no: 1, name: "Sut yig'ish", sub: 'smenalar, to\'lovlar', screens: [
    ['shifts', 'Smenalar', () => api.can('shifts.view_all'), 'smenalarni qabul qilish'],
    // collector's own payments only — when they lack the broad balances right
    ['mypays', "To'lovlarim", () => api.can('payments.view_own') && !api.can('debts.view'), "o'z to'lovlarim"],
  ] },
  { key: 'prod', no: 3, name: 'Ishlab chiqarish', sub: 'smena, qayta ishlash', screens: [
    // the technologist works by shifts; everyone after them by partiyas
    ['prod', () => (api.can('prod.work') ? 'Smena' : 'Partiya'), canProduce, () => (api.can('prod.work') ? 'texnolog smenasi, topshiriqlar' : 'bugungi partiyalar')], ['reprocess', 'Qayta ishlash', canReprocess, 'qayta ishlash'],
    ['prodLog', 'Oxirgi ishlarim', () => canProduce() && canProdJournal(), "o'zim bajargan ishlar"],
  ] },
  { key: 'stock', no: 4, name: 'Ombor', sub: 'qoldiq, topshirish, sanash', screens: [
    ['stock', 'Ombor', canStock, 'qoldiq, topshirish, sanash'], ['oxliq', 'Oxliq', canOxliq, 'oxliq'],
    ['received', 'Qabul qilinganlar', canReceived, 'omborga kirgan tayyor mahsulot'], ['docs', 'Hujjatlar', canDocs, 'ombor hujjatlari'],
  ] },
  { key: 'sales', no: 5, name: 'Savdo', sub: 'sotuv, savdolar, mijozlar', screens: [
    ['pos', 'Sotuv', canPos, 'sotuv'], ['posHist', 'Savdolar', canPosHistory, 'savdolar'], ['customers', 'Mijozlar', canPos, 'mijozlar'],
  ] },
  // The agent's own work lives in the separate "Yaya Agent" build (EXPO_PUBLIC_APP=agent);
  // the storekeeper's part (confirming orders, loading, the evening) is here.
  { key: 'agent', no: 6, name: 'Agent', sub: 'buyurtmalar, yuklama', screens: [
    ['agent', "Do'konlar", () => AGENT_APP && canAgent(), "do'konlar"], ['orders', 'Tasdiqlash', () => !AGENT_APP && canConfirm(), 'buyurtmalarni tasdiqlash'],
    ['loading', 'Yuklama', canLoad, 'agentga yuklama'], ['returns', 'Qaytarish', canReturns, 'qaytgan mahsulot va savat'],
    ['agentCash', 'Kassa olish', () => !AGENT_APP && canAgentCash(), 'agentlardan pul va xarajat'], ['agentLog', 'Oxirgilar', () => !AGENT_APP && canAgentLog(), 'oxirgi amallar'],
    ['agentMoney', 'Agentlar kassasi', () => !AGENT_APP && canAgentMoney(), 'agentlar kassasi va foydasi'],
  ] },
  // every order by product, whoever wrote it (6.7)
  { key: 'orderSum', no: 6, name: 'Buyurtmalar', sub: "mahsulotlar bo'yicha jami", screens: [['orderSum', 'Buyurtmalar', () => !AGENT_APP && canOrderTotals(), "mahsulotlar bo'yicha jami buyurtma"]] },
  // Moliya: the Kassa (cashbox rights), the open balances (7.8–7.11) and, for a balances
  // right without 7.4, every cashbox's movements of the day (amounts, no balances)
  { key: 'cash', no: 7, name: 'Moliya', sub: 'kassa, balanslar, kirim-chiqim', screens: [
    ['cash', 'Kassa', canCash, 'kassa: kirim, chiqim'], ['balances', 'Balanslar', canBalances, 'qarzdorlik va haqdorlik'],
    ['cashDay', 'Kirim-chiqim', canCashDay, 'bugungi barcha kirim va chiqimlar'],
  ] },
  { key: 'reports', no: 8, name: 'Hisobotlar', sub: 'kunlik ko\'rsatkichlar', screens: [['today', 'Kunlik', () => api.can('reports.view'), "kunlik ko'rsatkichlar"]] },
];
// which section a "Bugun" task belongs to (for the counts on Bo'limlar)
// Tezkor panel shortcuts: what each opens and whether this person may use it here
const QUICK = {
  pos: { sec: ['sales', 'pos'], ok: () => canPos() }, posHist: { sec: ['sales', 'posHist'], ok: () => canPosHistory() }, customers: { sec: ['sales', 'customers'], ok: () => canPos() },
  in_person: { cash: { dir: 'in', preset: { role: 'person', title: "Mijozdan to'lov" } }, ok: () => canCash() },
  in_agent: { cash: { dir: 'in', preset: { role: 'agent', title: "Agentdan to'lov" } }, ok: () => canCash() },
  out_staff: { cash: { dir: 'out', preset: { role: 'staff', title: "Xodimga to'lov" } }, ok: () => canCash() },
  cash_in: { cash: { dir: 'in', preset: null }, ok: () => canCash() }, cash_out: { cash: { dir: 'out', preset: null }, ok: () => canCash() },
  cash: { sec: ['cash', 'cash'], ok: () => canCash() },
  oxliq: { sec: ['stock', 'oxliq'], ok: () => canOxliq() },
  transfer: { form: 'transfer', ok: () => api.can('stock.transfer') || canStock() },
  writeoff: { form: 'writeoff', ok: () => api.can('stock.writeoff') || canStock() },
  expire: { form: 'expire', ok: () => api.can('stock.expire') },
  inventory: { form: 'inventory', ok: () => api.can('stock.inventory') || canStock() },
  stock: { sec: ['stock', 'stock'], ok: () => canStock() },
  prod: { sec: ['prod', 'prod'], ok: () => canProduce() }, reprocess: { sec: ['prod', 'reprocess'], ok: () => canReprocess() },
  shifts: { sec: ['milk', 'shifts'], ok: () => api.can('shifts.view_all') }, today: { sec: ['reports', 'today'], ok: () => api.can('reports.view') },
};
// a Kassa Kirim / Chiqim opened from the Tezkor panel (loads the cashboxes first)
function QuickCash({ dir, preset, onBack, onDone }) {
  const [o, setO] = useState(null);
  const [err, setErr] = useState('');
  useEffect(() => { api.finApi('GET', '/cash').then(setO).catch((e) => setErr(e.message)); }, []);
  if (!o) return (
    <View style={{ flex: 1 }}><Header title={preset?.title || (dir === 'in' ? 'Yangi kirim' : 'Yangi chiqim')} onBack={onBack} />
      <Text style={[s.muted, { padding: 16 }]}>{err || 'Yuklanmoqda...'}</Text></View>
  );
  return <TxForm dir={dir} overview={o} preset={preset} onBack={onBack} onDone={onDone} />;
}
const TASK_SECTION = { loading: 'agent', shift: 'milk', stock: 'stock', prod: 'prod', kirim: 'cash', orders: 'agent', agentCash: 'agent' };
const DAYS = ['Yakshanba', 'Dushanba', 'Seshanba', 'Chorshanba', 'Payshanba', 'Juma', 'Shanba'];
const MONTHS = ['yanvar', 'fevral', 'mart', 'aprel', 'may', 'iyun', 'iyul', 'avgust', 'sentabr', 'oktabr', 'noyabr', 'dekabr'];
const dateLine = () => { const d = new Date(); return `${DAYS[d.getDay()]}, ${d.getDate()}-${MONTHS[d.getMonth()]}`; };

// ---------------------------------------------------------------- small drawn icons (no icon font)
function NavIcon({ name, color }) {
  return <Icon d={ICONS[name === 'sections' ? 'sections' : name]} size={24} color={color} />;
}
// a section's icon in a soft square (ERP-style line icons instead of the permission numbers)
function SecIcon({ k, size = 40, on = false }) {
  return (
    <View style={{ width: size, height: size, borderRadius: Math.round(size * 0.3), backgroundColor: on ? C.accent : C.accentSoft, alignItems: 'center', justifyContent: 'center' }}>
      <Icon d={ICONS[k] ?? ICONS.sections} size={Math.round(size * 0.58)} color={on ? C.accentText : C.accent} />
    </View>
  );
}
function Count({ n }) {
  if (!n) return null;
  return (
    <View style={{ minWidth: 26, paddingHorizontal: 8, paddingVertical: 3, borderRadius: 99, backgroundColor: C.warnSoft, alignItems: 'center' }}>
      <Text style={{ color: C.warn, fontWeight: '800', fontSize: 13 }}>{n}</Text>
    </View>
  );
}

// ---------------------------------------------------------------- Bugun
function TodayTasks({ tick, sections, onTask, onSection, kiosk, onLogout }) {
  const me = api.me();
  const [tasks, setTasks] = useState(null);
  const [busy, setBusy] = useState(false);
  const load = async () => {
    setBusy(true);
    try { setTasks((await api.mobile('GET', '/today')).tasks ?? []); } catch { setTasks((t) => t ?? []); } finally { setBusy(false); }
  };
  useEffect(() => { load(); }, [tick]);
  // monoblok / desktop: big section tiles, content kept to a readable width
  const width = useWindowDimensions().width;
  const wide = width >= 760;
  const desk = width >= 900; // the sidebar shows the logo, outbox and sections
  return (
    <ScrollView contentContainerStyle={{ padding: desk ? 20 : 16, gap: 12, paddingBottom: 28, width: '100%', maxWidth: 1100, alignSelf: 'center' }} refreshControl={<RefreshControl refreshing={busy} onRefresh={load} />}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingTop: 6 }}>
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={s.muted} numberOfLines={1}>{dateLine()} · {me?.name || me?.login}{me?.role ? ` · ${me.role}` : ''}</Text>
          <Text style={s.h1}>Bugungi ishlar</Text>
        </View>
        {!desk && <OutboxBadge />}
        {!desk && <Logo size={40} />}
      </View>
      {kiosk && (
        <Pressable onPress={onLogout} style={[s.btnGhost, { paddingVertical: 10 }]}><Text style={s.btnGhostText}>⇄ Boshqa xodim</Text></Pressable>
      )}
      {tasks === null && <Text style={s.muted}>Yuklanmoqda…</Text>}
      {tasks?.length === 0 && (
        <View style={[s.card, { flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: C.okSoft, borderColor: C.okSoft }]}>
          <Text style={{ fontSize: 22, color: C.ok, fontWeight: '900' }}>✓</Text>
          <Text style={[s.text, { flex: 1, color: C.ok, fontWeight: '600' }]}>Hozircha kutib turgan ish yo'q</Text>
        </View>
      )}
      {(tasks ?? []).map((t) => (
        <Pressable key={t.key} disabled={!t.go} onPress={() => onTask(t)}
          style={({ pressed }) => [s.card, { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 14 },
            t.warn && { backgroundColor: C.warnSoft, borderColor: C.warnSoft }, pressed && { opacity: 0.7 }]}>
          <View style={{ flex: 1, gap: 2 }}>
            <Text style={[s.text, { fontWeight: '700', fontSize: 16 }, t.warn && { color: C.warn }]} numberOfLines={2}>{t.title}</Text>
            <Text style={{ fontSize: 13.5, color: t.warn ? C.warn : C.muted }}>{t.sub}</Text>
          </View>
          {!!t.action && (
            <View style={{ backgroundColor: C.accent, borderRadius: 10, paddingHorizontal: 14, paddingVertical: 10 }}>
              <Text style={{ color: C.accentText, fontWeight: '700', fontSize: 15 }}>{t.action}</Text>
            </View>
          )}
        </Pressable>
      ))}
      {sections.length > 0 && (
        <>
          <Text style={[s.label, { marginTop: 10 }]}>Bo'limlar</Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
            {sections.map((sec) => (
              <Pressable key={sec.key} onPress={() => onSection(sec.key)}
                style={({ pressed }) => [s.card, wide
                  ? { width: '23.6%', flexGrow: 0, minHeight: 150, justifyContent: 'space-between', gap: 12, padding: 18 }
                  : { width: '47.5%', flexGrow: 1, flexDirection: 'row', alignItems: 'center', gap: 10, padding: 12 }, pressed && { opacity: 0.7 }]}>
                <SecIcon k={sec.key} size={wide ? 52 : 36} />
                <View style={wide ? { gap: 2 } : { flex: 1 }}>
                  <Text style={[s.text, { fontWeight: wide ? '800' : '600', fontSize: wide ? 20 : 15 }]} numberOfLines={2}>{sec.name}</Text>
                  {wide && <Text style={{ fontSize: 13.5, color: C.muted }} numberOfLines={2}>{sec.list.map((x) => x[3]).join(', ')}</Text>}
                </View>
              </Pressable>
            ))}
          </View>
        </>
      )}
    </ScrollView>
  );
}

// ---------------------------------------------------------------- Bo'limlar
function SectionList({ sections, counts, onSection }) {
  return (
    <ScrollView contentContainerStyle={{ padding: 16, gap: 12, paddingBottom: 28, width: '100%', maxWidth: 900, alignSelf: 'center' }}>
      <View style={{ gap: 2, paddingTop: 6 }}>
        <Text style={s.muted}>Sizga ochiq bo'limlar</Text>
        <Text style={s.h1}>Bo'limlar</Text>
      </View>
      <View style={[s.card, { paddingVertical: 2 }]}>
        {sections.map((sec, i) => (
          <Pressable key={sec.key} onPress={() => onSection(sec.key)}
            style={({ pressed }) => [{ flexDirection: 'row', alignItems: 'center', gap: 14, paddingVertical: 13 }, i > 0 && { borderTopWidth: 1, borderColor: C.line }, pressed && { opacity: 0.6 }]}>
            <SecIcon k={sec.key} />
            <View style={{ flex: 1, gap: 1 }}>
              <Text style={[s.text, { fontWeight: '700' }]}>{sec.name}</Text>
              <Text style={{ fontSize: 13.5, color: C.muted }} numberOfLines={1}>{sec.list.map((x) => x[3]).join(', ')}</Text>
            </View>
            <Count n={counts[sec.key]} />
            <Text style={{ fontSize: 22, color: C.muted }}>›</Text>
          </Pressable>
        ))}
        {!sections.length && <Text style={[s.muted, { paddingVertical: 14 }]}>Sizga hali bo'lim ochilmagan. Rahbarga murojaat qiling.</Text>}
      </View>
    </ScrollView>
  );
}

// ---------------------------------------------------------------- desktop / monoblok sidebar
// On a wide screen (the 15.6" monoblok, a computer) the phone's bottom tabs become a
// left sidebar: Bugun, every open section by number (one tap from anywhere), and
// Profil / switching person at the bottom.
function SideItem({ label, sec, icon, on, count, onPress, mini }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="tab" accessibilityState={{ selected: on }} accessibilityLabel={label}
      style={({ pressed }) => [{ flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 46, paddingHorizontal: mini ? 0 : 10, borderRadius: 12 },
        mini && { justifyContent: 'center' }, on && { backgroundColor: C.accentSoft }, pressed && !on && { backgroundColor: C.bg }]}>
      {sec ? <SecIcon k={sec} size={30} on={on} />
        : <View style={{ width: 30, alignItems: 'center' }}><NavIcon name={icon} color={on ? C.accent : C.muted} /></View>}
      {!mini && <Text style={{ flex: 1, fontSize: 15, fontWeight: on ? '800' : '600', color: on ? C.accent : C.text }} numberOfLines={1}>{label}</Text>}
      {!mini && <Count n={count} />}
      {/* narrow: the count becomes a dot on the icon */}
      {mini && !!count && <View style={{ position: 'absolute', top: 6, right: 8, width: 10, height: 10, borderRadius: 5, backgroundColor: C.warn }} />}
    </Pressable>
  );
}
// The ‹‹ button by the name narrows the sidebar to icons only (the work area grows); ›› opens
// it again. Kept on this device.
function Sidebar({ sections, counts, tab, section, onToday, onSection, onMe, onLogout }) {
  const me = api.me();
  const kiosk = !!api.getSession()?.kiosk;
  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  const [mini, setMini] = useState(() => !!store.getKv('sideMini'));
  const toggle = () => setMini((m) => { store.setKv('sideMini', !m); return !m; });
  const toggleBtn = (
    <Pressable onPress={toggle} accessibilityRole="button" accessibilityLabel={mini ? 'Menyuni ochish' : "Menyuni yig'ish"}
      style={({ pressed }) => [{ width: 36, height: 36, borderRadius: 10, alignItems: 'center', justifyContent: 'center' }, pressed && { backgroundColor: C.bg }]}>
      <Icon d={mini ? ICONS.expand : ICONS.collapse} size={22} color={C.muted} />
    </Pressable>
  );
  return (
    <View style={{ width: mini ? 68 : 236, backgroundColor: C.card, borderRightWidth: 1, borderColor: C.line, paddingHorizontal: mini ? 8 : 10, paddingVertical: 12 }}>
      {mini ? (
        <View style={{ alignItems: 'center', gap: 6, paddingBottom: 10 }}>
          {toggleBtn}
          <OutboxBadge />
        </View>
      ) : (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 6, paddingBottom: 12 }}>
          <Logo size={30} />
          <Text style={{ flex: 1, fontSize: 19, fontWeight: '800', color: C.accent, letterSpacing: -0.3 }} numberOfLines={1}>{api.getBrand().companyName || 'Yaya'}</Text>
          <OutboxBadge />
          {toggleBtn}
        </View>
      )}
      <ScrollView contentContainerStyle={{ gap: 2 }}>
        <SideItem label="Bugun" icon="today" on={tab === 'today'} count={total} onPress={onToday} mini={mini} />
        {sections.length > 0 && !mini && <Text style={[s.label, { paddingHorizontal: 10, paddingTop: 14, paddingBottom: 4, fontSize: 11.5 }]}>Bo'limlar</Text>}
        {sections.length > 0 && mini && <View style={{ height: 1, backgroundColor: C.line, marginVertical: 8 }} />}
        {sections.map((sec) => (
          <SideItem key={sec.key} label={sec.name} sec={sec.key} on={tab === 'sections' && section === sec.key} count={counts[sec.key]} onPress={() => onSection(sec.key)} mini={mini} />
        ))}
      </ScrollView>
      <View style={{ borderTopWidth: 1, borderColor: C.line, paddingTop: 10, gap: 4 }}>
        <SideItem label={me?.name || me?.login || 'Profil'} icon="me" on={tab === 'me'} onPress={onMe} mini={mini} />
        {!!me?.role && !mini && <Text style={[s.muted, { fontSize: 13, paddingHorizontal: 50, marginTop: -8 }]} numberOfLines={1}>{me.role}</Text>}
        {kiosk && (
          <Pressable onPress={onLogout} accessibilityLabel="Boshqa xodim" style={({ pressed }) => [s.btnGhost, { paddingVertical: 11, marginTop: 6, paddingHorizontal: mini ? 0 : undefined }, pressed && { opacity: 0.7 }]}>
            <Text style={[s.btnGhostText, { fontSize: 15 }]}>{mini ? '⇄' : '⇄ Boshqa xodim'}</Text>
          </Pressable>
        )}
      </View>
    </View>
  );
}

export default function Home({ tick, refresh, onLogout }) {
  // some sections depend on places this person keeps (asked once)
  const [, setReady] = useState(0);
  useEffect(() => { loadOxliqPlaces().then(() => setReady((n) => n + 1)); }, []);
  useEffect(() => { loadReprocessStages().then(() => setReady((n) => n + 1)); }, []);
  useEffect(() => { loadPrepMine().then(() => setReady((n) => n + 1)); }, []);
  useEffect(() => { loadCash().then(() => setReady((n) => n + 1)); }, []);
  // the tabs of Agent stand as this person put them on this device; the first one opens first
  const tabsKey = `agentTabs:${api.me()?.id ?? 0}`;
  const [agentTabs, setAgentTabs] = useState(() => api.getLocal(tabsKey, []));
  const place = (k) => { const i = agentTabs.indexOf(k); return i < 0 ? 99 : i; };
  const sections = SECTIONS.map((sec) => ({ ...sec, list: sec.screens.filter((x) => x[2]()).map((x) => x.map((v, i) => (i !== 2 && typeof v === 'function' ? v() : v))) })).filter((sec) => sec.list.length)
    .map((sec) => (sec.key === 'agent' && agentTabs.length ? { ...sec, list: [...sec.list].sort((a, b) => place(a[0]) - place(b[0])) } : sec));
  const collector = api.can('collect.shift');
  // monoblok (15.6") / computer: sidebar layout
  const desk = useWindowDimensions().width >= 900;
  const innerOpen = useInnerHeaderOpen(); // a form inside a section has its own back arrow
  const [tab, setTab] = useState('today'); // today | sections | me
  const [section, setSection] = useState(null);
  const [screens, setScreens] = useState({}); // section key -> the screen open in it
  const [counts, setCounts] = useState({});
  const [full, setFull] = useState(false);
  // detail screens
  const [shiftId, setShiftId] = useState(null);
  const [kirimKey, setKirimKey] = useState(null); // a waiting Kirim opened from Bugun
  const [cardId, setCardId] = useState(null);
  const [payFor, setPayFor] = useState(null);
  const [stockForm, setStockForm] = useState(null); // { type, docId }
  const [quickCash, setQuickCash] = useState(null); // { dir, preset } from the Tezkor panel
  const [prodFocus, setProdFocus] = useState(null); // Bugun → Boshlash: only that quyma's products ({ stageId, key })
  const [prodView, setProdView] = useState(null);
  useEffect(() => { if (tab !== 'sections' || section !== 'prod') setProdFocus(null); }, [tab, section]); // { screen: 'new' | 'task' | 'close' | 'move', ... }
  const [orderShop, setOrderShop] = useState(null);
  const [visitShop, setVisitShop] = useState(null);
  const [agentWo, setAgentWo] = useState(false);
  const [posPreset, setPosPreset] = useState(null);
  const [loadAgent, setLoadAgent] = useState(null);
  const [backAgent, setBackAgent] = useState(null); // "Qaytarish" of one agent
  const [ordersFor, setOrdersFor] = useState(null); // Tasdiqlash opened for one agent: { agent, only, back, n }
  const [toast, setToast] = useState('');
  // Long-pressing the "Bugun" tab (2s) opens a collector's own shift history.
  const [histReq, setHistReq] = useState(0);
  // the task counts shown on Bo'limlar
  useEffect(() => {
    let alive = true;
    api.mobile('GET', '/today').then((r) => {
      if (!alive) return;
      const c = {};
      for (const t of r.tasks ?? []) { const k = TASK_SECTION[t.go]; if (k) c[k] = (c[k] ?? 0) + 1; }
      setCounts(c);
    }).catch(() => {});
    return () => { alive = false; };
  }, [tick]);

  const say = (m) => { setToast(m); setTimeout(() => setToast(''), 4000); };
  // leaving an open form / detail (the sidebar is always there on a wide screen)
  const clearDetail = () => {
    setLoadAgent(null); setBackAgent(null); setAgentWo(false); setVisitShop(null); setOrderShop(null); setProdView(null);
    setStockForm(null); setPayFor(null); setCardId(null); setShiftId(null); setKirimKey(null); setQuickCash(null);
  };
  const stockDone = (m) => { setStockForm(null); say(m); refresh(); };
  const prodDone = (m) => { setProdView(null); say(m); refresh(); };
  const openSection = (key, screen) => {
    setTab('sections'); setSection(key); setProdFocus(null);
    setOrdersFor(null);
    if (screen || key === 'agent') setScreens((x) => ({ ...x, [key]: screen }));
  };
  const onQuick = (k) => {
    const q = QUICK[k];
    if (!q) return;
    clearDetail();
    if (q.sec) openSection(...q.sec);
    else if (q.form) setStockForm({ type: q.form });
    else if (q.cash) setQuickCash(q.cash);
  };
  const onTask = (t) => {
    if (t.go === 'shift') setShiftId(t.id);
    else if (t.go === 'kirim') setKirimKey(t.id);
    else if (t.go === 'stock') openSection('stock', 'stock');
    else if (t.go === 'orders') { openSection('agent', 'orders'); if (t.id) setOrdersFor({ agent: t.id, only: t.only ?? 'auto', n: Date.now() }); } else if (t.go === 'agentCash') openSection('agent', 'agentCash');
    else if (t.to === 'returns') { openSection('agent', 'returns'); setBackAgent(t.id); } else if (t.go === 'loading') openSection('agent', 'loading');
    else if (t.go === 'prod') {
      if (t.log && canProdJournal()) { openSection('prod', 'prodLog'); return; } // a count to correct
      openSection('prod', 'prod');
      if (t.focus) setProdFocus({ stageId: t.stageId, key: t.focus });
      // straight to the quantity: a keep stage's product (Qopqoq yopish, Sovuqxona...) or a quyma
      // with one product to make; several products — that quyma's list (above)
      if (t.stageId && (t.productId || t.focus)) {
        api.erp('GET', '/prod/board').then((b) => {
          const st = (b?.stages ?? []).find((x) => x.id === t.stageId);
          if (!st) return;
          if (t.productId) {
            const w = st.waiting.find((x) => (t.batchId ? x.batch_id === t.batchId : x.product_id === t.productId));
            if (w) setProdView({ screen: 'move', stage: st, item: w });
            return;
          }
          const items = st.waiting.filter((w) => !w.stock && w.waiting && `${w.waiting.product_id}:${w.waiting.from}` === t.focus);
          if (items.length === 1) {
            const w = items[0];
            const pl = (b?.plan?.pour ?? []).find((x) => x.product_id === w.product_id);
            const left = pl ? Math.max(0, Math.round((pl.plan - pl.made) * 1000) / 1000) : null;
            setProdView({ screen: 'new', stageId: st.id, recipeId: w.recipe_id, productId: w.product_id, productName: w.product, planUnits: left || null, planHint: b?.plan?.suggest !== false, avail: w.waiting?.qty ?? null, waiting: w.waiting ? { productId: w.waiting.product_id, from: w.waiting.from, common: st.common } : null });
          }
        }).catch(() => { /* no internet: the list opens as before */ });
      }
    }
  };

  const sec = section && sections.find((x) => x.key === section);
  const screen = sec && (sec.list.find((x) => x[0] === screens[sec.key]) ?? sec.list[0])[0];

  let body;
  if (quickCash) body = <QuickCash {...quickCash} onBack={() => setQuickCash(null)} onDone={(m) => { setQuickCash(null); say(m); refresh(); }} />;
  else if (backAgent) body = <ReturnSheet agentId={backAgent} onBack={() => { setBackAgent(null); refresh(); }} onDone={(m) => { setBackAgent(null); say(m); refresh(); }} />;
  else if (loadAgent) body = <LoadingSheet agentId={loadAgent} onBack={() => setLoadAgent(null)} onConfirm={canConfirm() ? (a) => { setLoadAgent(null); openSection('agent', 'orders'); setOrdersFor({ agent: a.id, only: 'auto', back: a, n: Date.now() }); } : null} onDone={(m) => { setLoadAgent(null); say(m); refresh(); }} />;
  else if (agentWo) body = <AgentWriteoff onBack={() => setAgentWo(false)} onDone={(m) => { setAgentWo(false); say(m); refresh(); }} />;
  else if (visitShop) {
    body = <AgentShop shopId={visitShop} onBack={() => setVisitShop(null)} onOrder={(id) => { setVisitShop(null); setOrderShop(id); }}
      onDone={(m, next) => { const id = visitShop; setVisitShop(null); say(m); refresh(); if (next) setOrderShop(id); }} />;
  } else if (orderShop) body = <AgentOrder shopId={orderShop} onBack={() => setOrderShop(null)} onDone={(m) => { setOrderShop(null); say(m); refresh(); }} />;
  else if (prodView?.screen === 'new') {
    body = <NewTask stageId={prodView.stageId} recipeId={prodView.recipeId} productId={prodView.productId} productName={prodView.productName} planKg={prodView.planKg} planUnits={prodView.planUnits} planHint={prodView.planHint !== false} avail={prodView.avail} waiting={prodView.waiting} onBack={() => setProdView(null)} onDone={(id) => setProdView({ screen: 'task', id })} />;
  } else if (prodView?.screen === 'move' && prodView.item.batch_id) {
    const Card = prodView.stage.code === 'finished' ? BatchAccept : BatchStep;
    body = <Card stage={prodView.stage} item={prodView.item} correct={prodView.correct} onBack={() => setProdView(null)} onDone={prodDone} />;
  } else if (prodView?.screen === 'move') body = <MoveScreen stage={prodView.stage} item={prodView.item} onBack={() => setProdView(null)} onDone={prodDone} />;
  else if (prodView?.screen === 'task') body = <TaskScreen id={prodView.id} onBack={() => { setProdView(null); refresh(); }} onDone={prodDone} />;
  else if (prodView?.screen === 'multiNew') body = <MultiNew {...prodView.for} onBack={() => setProdView(null)} onDone={(id) => setProdView({ screen: 'multi', id })} />;
  else if (prodView?.screen === 'multi') body = <MultiTask id={prodView.id} onBack={() => { setProdView(null); refresh(); }} onDone={prodDone} />;
  else if (prodView?.screen === 'close') body = <CloseShift onBack={() => setProdView(null)} onDone={prodDone} />;
  else if (stockForm?.type === 'keep') body = <KeepForm onBack={() => setStockForm(null)} onDone={stockDone} />;
  else if (stockForm?.type === 'tosale') body = <ToSaleForm onBack={() => setStockForm(null)} onDone={stockDone} />;
  else if (stockForm?.type === 'writeoff') body = <WriteoffForm onBack={() => setStockForm(null)} onDone={stockDone} />;
  else if (stockForm?.type === 'expire') body = <ExpireForm onBack={() => setStockForm(null)} onDone={stockDone} />;
  else if (stockForm?.type === 'inventory') body = <InventoryForm docId={stockForm.docId} onBack={() => setStockForm(null)} onDone={stockDone} />;
  else if (stockForm) body = <StockForm type={stockForm.type} onBack={() => setStockForm(null)} onDone={stockDone} />;
  else if (payFor) body = <PaymentForm supplier={payFor} onBack={() => setPayFor(null)} onDone={(m) => { setPayFor(null); say(m); refresh(); }} />;
  else if (cardId) body = <SupplierCard id={cardId} onBack={() => setCardId(null)} onPay={setPayFor} />;
  else if (kirimKey) body = <TxDetail txKey={kirimKey} onBack={() => { setKirimKey(null); refresh(); }} onDone={(m) => { setKirimKey(null); say(m); refresh(); }} />;
  else if (shiftId) body = <ShiftDetail id={shiftId} onBack={() => setShiftId(null)} onChanged={refresh} onCard={setCardId} />;
  else if (tab === 'me') body = <Profile tick={tick} onLogout={onLogout} setFull={setFull} />;
  else if (tab === 'today' && collector) body = <Collector tick={tick} refresh={refresh} setFull={setFull} histReq={histReq} />;
  else if (tab === 'today') body = <TodayTasks tick={tick} sections={sections} onTask={onTask} onSection={(k) => openSection(k)} kiosk={!desk && !!api.getSession()?.kiosk} onLogout={onLogout} />;
  else if (!sec) body = <SectionList sections={sections} counts={counts} onSection={(k) => openSection(k)} />;
  else {
    let inner;
    if (screen === 'agent') inner = <AgentShops tick={tick} onOrder={setVisitShop} onWriteoff={() => setAgentWo(true)} onChanged={(m) => { say(m); refresh(); }} />;
    else if (screen === 'orders') inner = <OrderConfirm key={ordersFor?.n ?? 0} start={ordersFor} back={ordersFor?.back && { name: ordersFor.back.name, onPress: () => { const { id } = ordersFor.back; openSection('agent', 'loading'); setLoadAgent(id); } }} tick={tick} onDone={(m) => { say(m); refresh(); }} />;
    else if (screen === 'returns') inner = <ReturnsDay tick={tick} onAgent={setBackAgent} />;
    else if (screen === 'loading') inner = <LoadingDay tick={tick} onAgent={setLoadAgent} />;
    else if (screen === 'pos') inner = <Pos preset={posPreset} onPresetUsed={() => setPosPreset(null)} onDone={(m) => { say(m); refresh(); }} />;
    else if (screen === 'customers') inner = <Customers tick={tick} onDone={(m) => { say(m); refresh(); }} />;
    else if (screen === 'posHist') inner = <PosHistory tick={tick} onDone={(m) => { say(m); refresh(); }} onReturn={(p) => { setPosPreset(p); openSection('sales', 'pos'); }} />;
    else if (screen === 'reprocess') inner = <Reprocess tick={tick} onDone={(m) => { say(m); refresh(); }} />;
    else if (screen === 'cash') inner = <Cash tick={tick} onDone={(m) => { say(m); refresh(); }} />;
    else if (screen === 'balances') inner = <Balances tick={tick} />;
    else if (screen === 'agentCash') inner = <AgentCash tick={tick} onDone={(m) => { say(m); refresh(); }} />;
    else if (screen === 'agentLog') inner = <AgentLog tick={tick} onDone={(m) => { say(m); refresh(); }} />;
    else if (screen === 'orderSum') inner = <OrderTotals tick={tick} />;
    else if (screen === 'agentMoney') inner = <AgentMoney tick={tick} />;
    else if (screen === 'cashDay') inner = <CashDay tick={tick} />;
    else if (screen === 'oxliq') inner = <Oxliq tick={tick} onDone={(m) => { say(m); refresh(); }} />;
    else if (screen === 'today') inner = <Today onShift={setShiftId} />;
    else if (screen === 'dashboard') inner = <Dashboard />;
    else if (screen === 'shifts') inner = <Shifts onShift={setShiftId} tick={tick} />;
    else if (screen === 'prod') inner = <Production tick={tick} focus={prodFocus} onAll={() => setProdFocus(null)} onNew={(x) => setProdView({ screen: 'new', ...x })} onMove={(x) => setProdView({ screen: 'move', ...x })} onTask={(id) => setProdView({ screen: 'task', id })} onMulti={(id) => setProdView({ screen: 'multi', id })} onMultiNew={(x) => setProdView({ screen: 'multiNew', for: x })} onClose={() => setProdView({ screen: 'close' })} />;
    else if (screen === 'stock') inner = <Stock tick={tick} onForm={(type, docId) => setStockForm({ type, docId })} />;
    else if (screen === 'mypays') inner = <MyPayments />;
    else if (screen === 'prodLog') inner = <ProdJournal tick={tick} onTask={(id) => setProdView({ screen: 'task', id })} onCard={(x) => setProdView({ screen: 'move', stage: { id: x.stage_id, name: x.stage }, item: { ...x, edit: true } })} onAccepted={(stage, x) => setProdView({ screen: 'move', stage, item: x, correct: true })} />;
    else if (screen === 'received' || screen === 'docs') inner = <StockDocs key={screen} tick={tick} kind={screen} onDone={(m) => { say(m); refresh(); }} />;
    const dragTabs = sec.key === 'agent' && (
      <DragTabs pill={desk} items={sec.list} active={screen} onPick={(k) => { setOrdersFor(null); setScreens((x) => ({ ...x, agent: k })); }}
        onReorder={(keys) => {
          setScreens((x) => ({ ...x, agent: screen })); setAgentTabs(keys); api.setLocal(tabsKey, keys);
          say(`Agent bo'limi endi "${sec.list.find((x) => x[0] === keys[0])[1]}"dan ochiladi`);
        }} />
    );
    body = (
      <View style={{ flex: 1 }}>
        {innerOpen ? null : desk ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 16, paddingHorizontal: 16, paddingTop: 12, paddingBottom: 8 }}>
            <Text style={[s.h1, { fontSize: 24 }]} numberOfLines={1}>{sec.name}</Text>
            {sec.list.length > 1 && (dragTabs || (
              <View style={{ flexDirection: 'row', gap: 6, backgroundColor: C.card, borderWidth: 1, borderColor: C.line, borderRadius: 99, padding: 4 }}>
                {sec.list.map(([k, label]) => (
                  <Pressable key={k} onPress={() => setScreens((x) => ({ ...x, [sec.key]: k }))}
                    style={{ paddingHorizontal: 18, paddingVertical: 9, borderRadius: 99, backgroundColor: screen === k ? C.accent : 'transparent' }}>
                    <Text style={{ fontSize: 15, fontWeight: '700', color: screen === k ? C.accentText : C.muted }}>{label}</Text>
                  </Pressable>
                ))}
              </View>
            ))}
          </View>
        ) : <Header root title={sec.name} onBack={() => setSection(null)} />}
        {!innerOpen && !desk && sec.list.length > 1 && (dragTabs ? (
          <ScrollView horizontal scrollEnabled showsHorizontalScrollIndicator={false} style={{ flexGrow: 0 }} contentContainerStyle={{ paddingHorizontal: 12, paddingBottom: 8 }}>{dragTabs}</ScrollView>
        ) : (
          <View style={{ flexDirection: 'row', gap: 8, paddingHorizontal: 12, paddingBottom: 8 }}>
            {sec.list.map(([k, label]) => (
              <Pressable key={k} onPress={() => setScreens((x) => ({ ...x, [sec.key]: k }))}
                style={{ paddingHorizontal: 16, paddingVertical: 9, borderRadius: 99, borderWidth: 1,
                  borderColor: screen === k ? C.accent : C.line, backgroundColor: screen === k ? C.accent : C.card }}>
                <Text style={{ fontSize: 14.5, fontWeight: screen === k ? '700' : '500', color: screen === k ? C.accentText : C.text }}>{label}</Text>
              </Pressable>
            ))}
          </View>
        ))}
        <View style={{ flex: 1 }}>{inner}</View>
      </View>
    );
  }

  const detail = !!(agentWo || loadAgent || backAgent || visitShop || orderShop || prodView || stockForm || payFor || cardId || shiftId || kirimKey || quickCash);
  const chrome = !full && !detail;
  const me = api.me();
  const NAV = [['today', 'Bugun'], ['sections', "Bo'limlar"], ['me', 'Profil']];
  // only shortcuts this person may use here; none → no button
  const quick = (me?.quick ?? []).filter((x) => QUICK[x.key]?.ok());
  const sidebar = desk && !full && (
    <Sidebar sections={sections} counts={counts} tab={tab} section={section} onLogout={onLogout}
      onToday={() => { clearDetail(); setTab('today'); }} onMe={() => { clearDetail(); setTab('me'); }}
      onSection={(k) => { clearDetail(); openSection(k); }} />
  );
  return (
    <View style={{ flex: 1, backgroundColor: C.bg, flexDirection: desk ? 'row' : 'column' }}>
      {sidebar}
      <View style={{ flex: 1 }}>
      {/* phone: unsent documents stay visible in a corner on every screen (the desktop shows them in the sidebar) */}
      {!desk && !(tab === 'today') && <View pointerEvents="box-none" style={{ position: 'absolute', right: 12, bottom: 84, zIndex: 50 }}><OutboxBadge /></View>}
      {/* a collector's shift screen keeps its top bar, exactly as before */}
      {chrome && tab === 'today' && collector && (
        <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12, paddingVertical: 8, gap: 10, borderBottomWidth: 1, borderColor: C.line, backgroundColor: C.card }}>
          <Logo size={28} />
          <Text style={[s.text, { flex: 1, fontWeight: '700' }]} numberOfLines={1}>{api.getBrand().companyName || 'Yaya'}</Text>
          <OutboxBadge />
          <Text style={s.muted} numberOfLines={1}>{me?.name || me?.login}{me?.role ? ` · ${me.role}` : ''}</Text>
          {api.getSession()?.kiosk && (
            <Pressable onPress={onLogout} style={[s.btnGhost, { paddingVertical: 8, paddingHorizontal: 14 }]}>
              <Text style={s.btnGhostText}>⇄ Almashish</Text>
            </Pressable>
          )}
        </View>
      )}
      {(canProduce() || canStock() || api.can('alerts.view')) && <AlertBanner tick={tick} />}
      {!!toast && <View style={{ backgroundColor: C.ok, padding: 12 }}><Text style={{ color: '#fff', fontSize: 17, fontWeight: '700' }}>{toast}</Text></View>}
      <View style={{ flex: 1 }}>{body}</View>
      </View>
      {chrome && !desk && (
        <View style={{ flexDirection: 'row', borderTopWidth: 1, borderColor: C.line, backgroundColor: C.card, paddingTop: 8, paddingBottom: 10 }}>
          {NAV.map(([k, label]) => {
            const on = tab === k;
            const color = on ? C.accent : C.muted;
            const n = k === 'sections' ? Object.values(counts).reduce((a, b) => a + b, 0) : 0;
            return (
              <Pressable key={k} accessibilityRole="tab" accessibilityState={{ selected: on }}
                onPress={() => { if (k === 'sections' && tab === 'sections') setSection(null); setTab(k); }}
                onLongPress={k === 'today' && collector && api.can('collect.view_own_shifts') ? () => { setTab('today'); setHistReq((x) => x + 1); } : undefined}
                delayLongPress={2000}
                style={{ flex: 1, alignItems: 'center', gap: 4, paddingVertical: 4 }}>
                <View>
                  <NavIcon name={k} color={color} />
                  {n > 0 && <View style={{ position: 'absolute', top: -4, right: -10, minWidth: 18, height: 18, borderRadius: 9, backgroundColor: C.warn, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 4 }}>
                    <Text style={{ color: '#fff', fontSize: 11, fontWeight: '800' }}>{n}</Text></View>}
                </View>
                <Text style={{ fontSize: 12, fontWeight: on ? '700' : '500', color }}>{label}</Text>
              </Pressable>
            );
          })}
        </View>
      )}
      {!full && !!me?.id && quick.length > 0 && <QuickPanel userId={me.id} items={quick} onAction={onQuick} />}
    </View>
  );
}

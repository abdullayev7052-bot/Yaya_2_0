// Yaya Agent — the app of the agents (docs/AGENT_ILOVA.md). Built from the same project as
// Yaya 2.0 with EXPO_PUBLIC_VARIANT=agent (index.js, app.config.js).
import { Component, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Platform, Pressable, Text, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import * as api from '../api';
import Login from '../screens/Login';
import { C, isDark, s, setTheme } from '../ui';
import { goOf, pushRead, start, startSup, useAgent } from './core';
import { Order, Pay, Return, Sale, VisitOrder, VisitPay, VisitReturn, VisitSale } from './forms';
import { Hidden, Host, Icon, Nav, Tx, ask, toast } from './kit';
import { Car, Home, Kassa, Load, Me, Route, Shop, Shops, Trade, Visit, ordered } from './main';
import { Inbox, MyTasks, Back, Cash, Profit, Detail, Expense, History, MapPick, MyPrices, MyStatement, Info, ProductOrder, Settings, ShopInfo, ShopNew, ShopPrices, ShopStatement, Sync } from './more';
import { Report, SupReport } from './report';
import * as Sup from './sup';
import { OrderView, Orders, OrdersFilter } from './orders';
import { WoView, Writeoff } from './wo';
import { ShopsFilter } from './inv';
import { startNotify } from './notify';
import { applyUpdate, checkUpdate, startUpdates } from './updates';
import { onSettings, settings } from './t';

const TABS = [['home', 'Asosiy', 'home'], ['route', 'Marshrut', 'route'], ['shops', "Do'konlar", 'building-store'], ['trade', 'Savdo', 'shopping-cart'], ['kassa', 'Kassa', 'wallet'], ['me', 'Profil', 'user-circle']];
const SCREENS = { home: Home, route: Route, shops: Shops, trade: Trade, kassa: Kassa, me: Me, visit: Visit, visitSale: VisitSale, visitReturn: VisitReturn, visitOrder: VisitOrder, visitPay: VisitPay, sale: Sale, return: Return, order: Order, pay: Pay,
  shop: Shop, car: Car, load: Load, report: Report, history: History, detail: Detail, shopPrices: ShopPrices, prices: MyPrices, statement: MyStatement, shopStatement: ShopStatement, cash: Cash, profit: Profit, expense: Expense, back: Back,
  shopNew: ShopNew, shopInfo: ShopInfo, map: MapPick, settings: Settings, prodOrder: ProductOrder, info: Info, sync: Sync, inbox: Inbox,
  orders: Orders, ordersFilter: OrdersFilter, orderView: OrderView, writeoff: Writeoff, woView: WoView, shopsFilter: ShopsFilter, tasks: MyTasks };
// the supervisor's own screens (sup.js)
const SUP = { home: Sup.Home, problem: Sup.Problem, agents: Sup.Agents, agent: Sup.Agent, route: Sup.RouteDay, timeline: Sup.Timeline, event: Sup.Event, eventGoods: Sup.EventGoods, actions: Sup.Actions, action: Sup.Action, orders: Sup.Orders, order: Sup.Order,
  goods: Sup.AgentGoods, pays: Sup.Pays, agentStatement: Sup.AgentStatement, shopStatement: Sup.ShopStatement, entry: Sup.Entry, shops: Sup.Shops, shopList: Sup.Shops, shop: Sup.Shop, prices: Sup.Prices, shopEdit: Sup.ShopEdit, shopNew: Sup.ShopNew, orderNew: Sup.OrderNew,
  tasks: Sup.Tasks, taskList: Sup.Tasks, task: Sup.TaskView, taskNew: Sup.TaskNew, more: Sup.Boshqa, data: Sup.Data, log: Sup.Log, report: SupReport, settings: Sup.Settings, map: MapPick, inbox: Inbox };
const isTab = (n) => TABS.some((x) => x[0] === n);

class Guard extends Component {
  state = { err: null };
  static getDerivedStateFromError(err) { return { err }; }
  render() {
    if (!this.state.err) return this.props.children;
    return (
      <View style={{ flex: 1, justifyContent: 'center', padding: 24, gap: 14 }}>
        <Tx size={18} bold="800">Bu oynada xato chiqdi</Tx>
        <Tx color={C.muted}>Yozgan amallaringiz telefonda saqlangan.</Tx>
        <Text style={{ color: C.err }}>{String(this.state.err?.message ?? this.state.err)}</Text>
        <Pressable onPress={() => { this.setState({ err: null }); this.props.onReset?.(); }} style={s.btn}><Text style={s.btnText}>Bosh sahifaga</Text></Pressable>
      </View>
    );
  }
}

function usePopup(st, free, name, goTo) {
  const popped = useRef(new Set());
  const fresh = st.unread.filter((x) => !popped.current.has(x.id));
  useEffect(() => {
    if (!fresh.length || !free) return;
    const list = fresh.slice(0, 5); list.forEach((x) => popped.current.add(x.id));
    const one = list.length === 1 ? list[0] : null;
    ask({
      title: one ? one.title : `Yangi xabarlar (${fresh.length})`,
      text: one ? one.text : list.map((x) => `• ${x.title}: ${x.text}`).join('\n\n'),
      opts: [
        ...(one?.go ? [{ t: 'Ochish', kind: 'main', fn: () => { pushRead([one.id]); goTo(...goOf(one.go)); } }] : []),
        ...(!one ? [{ t: "Barcha xabarlar", kind: 'main', fn: () => goTo('inbox') }] : []),
        { t: 'Tushunarli', kind: one?.go ? 'ghost' : !one ? 'ghost' : 'main', fn: () => pushRead(list.map((x) => x.id)) },
      ],
    });
  }, [fresh.map((x) => x.id).join(), name]);
}
function Main() {
  const st = useAgent();
  const [stack, setStack] = useState(() => [{ n: ordered(TABS, settings().nav)[0][0], p: {}, k: 0 }]);
  const keys = useRef(1);
  const make = (n, p) => ({ n, p: p ?? {}, k: keys.current++ });
  const home = useCallback(() => setStack([make('home')]), []);
  const go = useCallback((n, p) => setStack((x) => [...x, make(n, p)]), []);
  const back = useCallback(() => setStack((x) => (x.length > 1 ? x.slice(0, -1) : x[0].n === ordered(TABS, settings().nav)[0][0] ? x : [make(ordered(TABS, settings().nav)[0][0])])), []);
  const tab = useCallback((n, p) => setStack([make(n, p)]), []);
  const replace = useCallback((n, p) => setStack((x) => [...x.slice(0, -1), make(n, p)]), []);
  useEffect(() => startUpdates(), []);
  useEffect(() => { start(); let off = null; startNotify((n) => setStack((x) => [x[0], make(n)])).then((f) => { off = f; }); return () => off?.(); }, []);
  const top = stack[stack.length - 1];
  // a new message pops up first: on entry, and later on a main section (never over a form being filled)
  usePopup(st, isTab(top.n), top.n, (g) => setStack((x) => [x[0], make(g)]));
  const first = ordered(TABS, settings().nav)[0][0];
  const nav = useMemo(() => ({ go, back, tab, replace, name: top.n, canBack: stack.length > 1 || top.n !== first }), [go, back, tab, replace, top.n, stack.length, first]);
  // the screens under the top one stay as they are: what was typed there is not lost
  return (
    <Nav.Provider value={nav}>
      <View style={{ flex: 1 }}>
        {stack.map((x) => {
          const X = SCREENS[x.n] ?? Home; const on = x === top;
          const { key, ...p } = x.p;
          return <View key={x.k} style={{ flex: 1, display: on ? 'flex' : 'none' }}><Guard onReset={home}>{on || stack.length - stack.indexOf(x) < 7 ? <Frozen on={on}><X {...p} id={key} tabs={TABS} /></Frozen> : null}</Guard></View>;
        })}
      </View>
      {isTab(top.n) || ['car', 'report'].includes(top.n) ? (
        <View style={{ flexDirection: 'row', backgroundColor: C.card, borderTopWidth: 1, borderTopColor: C.line, paddingTop: 5, paddingBottom: 5 }}>
          {ordered(TABS, settings().nav).map(([n, l, i]) => {
            const on = n === top.n; const dot = (n === 'me' || n === 'home') && st.loads.some((x) => x.status === 'sent');
            return (
              <Pressable key={n} onPress={() => tab(n)} accessibilityRole="tab" accessibilityState={{ selected: on }} style={{ flex: 1, alignItems: 'center', gap: 2, minHeight: 48, justifyContent: 'center' }}>
                <Icon n={i} size={24} color={on ? C.accent : C.muted} />
                <Tx size={11} grow={0.15} bold={on ? '700' : '500'} color={on ? C.accent : C.muted} numberOfLines={1}>{l}</Tx>
                {dot ? <View style={{ position: 'absolute', top: 2, right: '28%', width: 9, height: 9, borderRadius: 5, backgroundColor: '#FF7A1A' }} /> : null}
              </Pressable>
            );
          })}
        </View>
      ) : null}
      <Host />
    </Nav.Provider>
  );
}
// The same frame for the supervisor: no snapshot, no queue; the bell has the messages of their own.
function SupMain() {
  const st = useAgent();
  const bar = Sup.barOf();
  const [stack, setStack] = useState(() => [{ n: bar[0][0], p: {}, k: 0 }]);
  const keys = useRef(1);
  const make = (n, p) => ({ n, p: p ?? {}, k: keys.current++ });
  const first = bar[0][0]; const top = stack[stack.length - 1];
  useEffect(() => startUpdates(), []);
  useEffect(() => { startSup(); let off = null; startNotify((g) => setStack((x) => [x[0], make(...goOf(g))])).then((f) => { off = f; }); return () => off?.(); }, []);
  usePopup(st, Sup.TABS.some((x) => x[0] === top.n), top.n, (n, p) => setStack((x) => [x[0], make(n, p)]));
  const nav = {
    name: top.n, canBack: stack.length > 1 || top.n !== first,
    go: (n, p) => (n === 'sync' ? toast("Internet yo'q. Internet kelganda o'zi yangilanadi.") : setStack((x) => [...x, make(n, p)])),
    back: () => setStack((x) => (x.length > 1 ? x.slice(0, -1) : x[0].n === first ? x : [make(first)])),
    tab: (n, p) => setStack([make(n, p)]), replace: (n, p) => setStack((x) => [...x.slice(0, -1), make(n, p)]),
  };
  return (
    <Nav.Provider value={nav}>
      <View style={{ flex: 1 }}>
        {stack.map((x, i) => {
          const X = SUP[x.n] ?? Sup.Home; const on = x === top;
          return <View key={x.k} style={{ flex: 1, display: on ? 'flex' : 'none' }}><Guard onReset={() => nav.tab(first)}>{on || stack.length - i < 7 ? <Hidden.Provider value={!on}><X {...x.p} tabs={Sup.TABS} /></Hidden.Provider> : null}</Guard></View>;
        })}
      </View>
      {Sup.TABS.some((x) => x[0] === top.n) ? (
        <View style={{ flexDirection: 'row', backgroundColor: C.card, borderTopWidth: 1, borderTopColor: C.line, paddingTop: 5, paddingBottom: 5 }}>
          {bar.map(([n, l, i]) => {
            const on = n === top.n;
            return (
              <Pressable key={n} onPress={() => nav.tab(n)} accessibilityRole="tab" accessibilityState={{ selected: on }} style={{ flex: 1, alignItems: 'center', gap: 2, minHeight: 48, justifyContent: 'center' }}>
                <Icon n={i} size={24} color={on ? C.accent : C.muted} />
                <Tx size={11} grow={0.15} bold={on ? '700' : '500'} color={on ? C.accent : C.muted} numberOfLines={1}>{l}</Tx>
              </Pressable>
            );
          })}
        </View>
      ) : null}
      <Host />
    </Nav.Provider>
  );
}
// a hidden screen does not register the phone's back button: only the top one answers it
function Frozen({ children, on }) { const kept = useRef(children); if (on) kept.current = children; return <Hidden.Provider value={!on}>{kept.current}</Hidden.Provider>; }

// The account is neither an agent nor a supervisor — or this copy of the app is older than the role
// (an APK just installed runs the JS it carries): look for the newer one first and go on with it.
function NoRole() {
  const [busy, setBusy] = useState(true);
  useEffect(() => {
    let on = true; const end = () => on && setBusy(false); const t = setTimeout(end, 30000);
    checkUpdate().then((r) => (r && on ? applyUpdate() : end())).catch(end);
    return () => { on = false; clearTimeout(t); };
  }, []);
  if (busy) return <View style={{ flex: 1, justifyContent: 'center', padding: 24, gap: 14 }}><ActivityIndicator color={C.accent} /><Text style={[s.muted, { textAlign: 'center' }]}>Ilova yangilanishi tekshirilmoqda…</Text></View>;
  return (
    <View style={{ flex: 1, justifyContent: 'center', padding: 24, gap: 14 }}>
      <Text style={s.h2}>Bu ilova agentlar va supervayzerlar uchun</Text>
      <Text style={s.muted}>Sizning hisobingizda "Agent" yoki "Supervayzer" roli yo'q. Rahbarga ayting yoki boshqa hisob bilan kiring.</Text>
      <Pressable onPress={() => api.logout()} style={s.btn}><Text style={s.btnText}>Boshqa hisob bilan kirish</Text></Pressable>
    </View>
  );
}

function Root() {
  const [session, setSession] = useState(api.getSession());
  const [, tick] = useState(0);
  useEffect(() => api.onSession(setSession), []);
  useEffect(() => onSettings(() => tick((x) => x + 1)), []);
  useEffect(() => { api.refreshBrand(); }, []);
  if (!session) return <Login onDone={() => setSession(api.getSession())} />;
  const has = (k) => session.user.permissions.includes(k);
  if (!has('sales.agent') && has('sales.supervisor')) return <SupMain key={session.user.id} />;
  if (!has('sales.agent')) {
    return <NoRole />;
  }
  return <Main key={session.user.id} />;
}

// night mode is the agent's own setting (Sozlama): the colours in C change in place and every screen draws again
const theme = () => { const d = !!settings().dark; if (d !== isDark()) setTheme(d ? 'dark' : 'light'); return d; };
export default function App() {
  const [, tick] = useState(0);
  useEffect(() => { if (Platform.OS === 'web') document.title = 'Yaya Agent'; }, []);
  useEffect(() => onSettings(() => tick((x) => x + 1)), []);
  useEffect(() => api.onSession(() => tick((x) => x + 1)), []);
  const dark = theme();
  useEffect(() => { if (Platform.OS === 'web') { document.body.style.backgroundColor = C.bg; document.documentElement.style.colorScheme = dark ? 'dark' : 'light'; } }, [dark]);
  return (
    <SafeAreaProvider>
      <SafeAreaView style={s.screen} edges={['top', 'bottom']}>
        <StatusBar style={dark ? 'light' : 'dark'} />
        <Guard><Root /></Guard>
      </SafeAreaView>
    </SafeAreaProvider>
  );
}

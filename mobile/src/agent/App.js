// Yaya Agent — the app of the agents (docs/AGENT_ILOVA.md). Built from the same project as
// Yaya 2.0 with EXPO_PUBLIC_VARIANT=agent (index.js, app.config.js).
import { Component, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Platform, Pressable, Text, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import * as api from '../api';
import Login from '../screens/Login';
import { C, s } from '../ui';
import { start, useAgent } from './core';
import { Order, Pay, Return, Sale, VisitOrder, VisitPay, VisitReturn, VisitSale } from './forms';
import { Hidden, Host, Icon, Nav, Tx } from './kit';
import { Car, Home, Kassa, Load, Me, Route, Shop, Shops, Trade, Visit, ordered } from './main';
import { Back, Cash, Profit, Detail, Expense, History, MapPick, MyPrices, MyStatement, Info, ProductOrder, Settings, ShopInfo, ShopNew, ShopPrices, ShopStatement, Sync } from './more';
import { Report } from './report';
import { startNotify } from './notify';
import { onSettings, settings } from './t';

const TABS = [['home', 'Asosiy', 'home'], ['route', 'Marshrut', 'route'], ['shops', "Do'konlar", 'building-store'], ['trade', 'Savdo', 'shopping-cart'], ['kassa', 'Kassa', 'wallet'], ['me', 'Profil', 'user-circle']];
const SCREENS = { home: Home, route: Route, shops: Shops, trade: Trade, kassa: Kassa, me: Me, visit: Visit, visitSale: VisitSale, visitReturn: VisitReturn, visitOrder: VisitOrder, visitPay: VisitPay, sale: Sale, return: Return, order: Order, pay: Pay,
  shop: Shop, car: Car, load: Load, report: Report, history: History, detail: Detail, shopPrices: ShopPrices, prices: MyPrices, statement: MyStatement, shopStatement: ShopStatement, cash: Cash, profit: Profit, expense: Expense, back: Back,
  shopNew: ShopNew, shopInfo: ShopInfo, map: MapPick, settings: Settings, prodOrder: ProductOrder, info: Info, sync: Sync };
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
  useEffect(() => { start(); let off = null; startNotify((n) => setStack((x) => [x[0], make(n)])).then((f) => { off = f; }); return () => off?.(); }, []);
  const top = stack[stack.length - 1];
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
// a hidden screen does not register the phone's back button: only the top one answers it
function Frozen({ children, on }) { const kept = useRef(children); if (on) kept.current = children; return <Hidden.Provider value={!on}>{kept.current}</Hidden.Provider>; }

function Root() {
  const [session, setSession] = useState(api.getSession());
  const [, tick] = useState(0);
  useEffect(() => api.onSession(setSession), []);
  useEffect(() => onSettings(() => tick((x) => x + 1)), []);
  useEffect(() => { api.refreshBrand(); }, []);
  if (!session) return <Login onDone={() => setSession(api.getSession())} />;
  if (!session.user.permissions.includes('sales.agent')) {
    return (
      <View style={{ flex: 1, justifyContent: 'center', padding: 24, gap: 14 }}>
        <Text style={s.h2}>Bu ilova faqat agentlar uchun</Text>
        <Text style={s.muted}>Sizning hisobingizda "Agent" roli yo'q. Rahbarga ayting yoki boshqa hisob bilan kiring.</Text>
        <Pressable onPress={() => api.logout()} style={s.btn}><Text style={s.btnText}>Boshqa hisob bilan kirish</Text></Pressable>
      </View>
    );
  }
  return <Main key={session.user.id} />;
}

export default function App() {
  useEffect(() => { if (Platform.OS === 'web') document.title = 'Yaya Agent'; }, []);
  return (
    <SafeAreaProvider>
      <SafeAreaView style={s.screen} edges={['top', 'bottom']}>
        <StatusBar style="dark" />
        <Guard><Root /></Guard>
      </SafeAreaView>
    </SafeAreaProvider>
  );
}

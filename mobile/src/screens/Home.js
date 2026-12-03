import { useEffect, useState } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import * as api from '../api';
import { Logo } from '../components';
import Collector from './Collector';
import Profile from './Profile';
import { Debts, MyPayments, Payments, ShiftDetail, Shifts, Today } from './Office';
import { PaymentForm, SupplierCard } from './Supplier';
import { InventoryForm, Stock, StockForm, canStock } from './Stock';
import { CloseShift, MoveScreen, NewTask, Production, TaskScreen, canProduce } from './Production';
import { AgentOrder, AgentShop, AgentShops, AgentWriteoff, canAgent } from './Agent';
import { LoadingDay, LoadingSheet, canLoad } from './Loading';
import { Pos, canPos } from './Pos';
import { PosHistory } from './PosHistory';
import { Customers } from './Customers';
import { Oxliq, canOxliq, loadOxliqPlaces } from './Oxliq';
import { Reprocess, canReprocess, loadReprocessStages } from './Reprocess';
import { Cash, canCash, loadCash } from './Cash';
import { AlertBanner } from '../AlertBanner';
import { OutboxBadge } from '../Outbox';
import { C, s } from '../ui';

// One app for all staff. The sections shown depend only on the person's permissions:
// a collector sees the shift; a storekeeper or accountant sees shifts to accept,
// debts and payments; a manager sees the day's figures as well.
const AGENT_APP = process.env.EXPO_PUBLIC_APP === 'agent';
const TABS = [
  ['collect', 'Smena', () => api.can('collect.shift')],
  // Agent work (shops, loads to agents, the evening) is not in Yaya 2.0 any more: it goes to
  // the separate "Yaya Agent" build (EXPO_PUBLIC_APP=agent) and the panel's Agent section.
  ['agent', "Do'konlar", () => AGENT_APP && canAgent()],
  ['loading', 'Yuklama', () => AGENT_APP && canLoad()],
  ['pos', 'Sotuv', canPos],
  ['posHist', 'Savdolar', canPos],
  ['customers', 'Mijozlar', canPos],
  ['oxliq', 'Oxliq', canOxliq],
  ['today', 'Kun', () => api.can('reports.view')],
  ['shifts', 'Smenalar', () => api.can('shifts.view_all')],
  ['prod', 'Ishlab chiqarish', canProduce],
  ['reprocess', 'Qayta ishlash', canReprocess],
  ['stock', 'Ombor', canStock],
  ['cash', 'Kassa', canCash],
  ['debts', 'Qarzlar', () => api.can('debts.view')],
  ['pays', 'To\'lovlar', () => api.can('debts.view')],
  // Collector's own payments only — shown when they lack the broad debts.view.
  ['mypays', 'To\'lovlarim', () => api.can('payments.view_own') && !api.can('debts.view')],
  ['me', 'Profil', () => true],
];

export default function Home({ tick, refresh, onLogout }) {
  // the Oxliq tab depends on the warehouses this person keeps (asked once)
  const [, setOxReady] = useState(0);
  useEffect(() => { loadOxliqPlaces().then(() => setOxReady((n) => n + 1)); }, []);
  // …and the Qayta ishlash tab on the reprocessing stages they may run
  useEffect(() => { loadReprocessStages().then(() => setOxReady((n) => n + 1)); }, []);
  // …and the Kassa tab on finance rights or a cashbox they keep
  useEffect(() => { loadCash().then(() => setOxReady((n) => n + 1)); }, []);
  const tabs = TABS.filter((t) => t[2]());
  const [tab, setTab] = useState(tabs[0][0]);
  const [full, setFull] = useState(false);
  // Detail screens opened from the office tabs.
  const [shiftId, setShiftId] = useState(null);
  const [cardId, setCardId] = useState(null);
  const [payFor, setPayFor] = useState(null);
  // Warehouse form: { type, docId } (hand over / write off / count).
  const [stockForm, setStockForm] = useState(null);
  // Technologist screens: { screen: 'new' | 'task' | 'close', id }.
  const [prodView, setProdView] = useState(null);
  // Agent: the order screen of one shop.
  const [orderShop, setOrderShop] = useState(null);
  // Agent: the visit screen of one shop.
  const [visitShop, setVisitShop] = useState(null);
  const [agentWo, setAgentWo] = useState(false);
  // a return started from the sales history (goes to the Sotuv screen)
  const [posPreset, setPosPreset] = useState(null);
  // Storekeeper: the loading sheet of one agent.
  const [loadAgent, setLoadAgent] = useState(null);
  const [toast, setToast] = useState('');
  // Long-pressing the "Smena" tab (2s) opens the collector's own shift history,
  // even while a shift is open. Bumping this counter signals the request.
  const [histReq, setHistReq] = useState(0);
  const current = tabs.some((t) => t[0] === tab) ? tab : tabs[0][0];
  const me = api.me();

  let body;
  const stockDone = (m) => { setStockForm(null); setToast(m); setTimeout(() => setToast(''), 4000); refresh(); };
  const prodDone = (m) => { setProdView(null); setToast(m); setTimeout(() => setToast(''), 4000); refresh(); };
  const say = (m) => { setToast(m); setTimeout(() => setToast(''), 4000); };
  if (loadAgent) {
    body = <LoadingSheet agentId={loadAgent} onBack={() => setLoadAgent(null)} onDone={(m) => { setLoadAgent(null); say(m); refresh(); }} />;
  } else if (agentWo) {
    body = <AgentWriteoff onBack={() => setAgentWo(false)} onDone={(m) => { setAgentWo(false); say(m); refresh(); }} />;
  } else if (visitShop) {
    body = <AgentShop shopId={visitShop} onBack={() => setVisitShop(null)} onOrder={(id) => { setVisitShop(null); setOrderShop(id); }}
      onDone={(m, next) => { const id = visitShop; setVisitShop(null); say(m); refresh(); if (next) setOrderShop(id); }} />;
  } else if (orderShop) {
    body = <AgentOrder shopId={orderShop} onBack={() => setOrderShop(null)} onDone={(m) => { setOrderShop(null); setToast(m); setTimeout(() => setToast(''), 4000); refresh(); }} />;
  } else if (prodView?.screen === 'new') {
    body = <NewTask stageId={prodView.stageId} recipeId={prodView.recipeId} productId={prodView.productId} productName={prodView.productName} planKg={prodView.planKg} planUnits={prodView.planUnits} planHint={prodView.planHint !== false} avail={prodView.avail} onBack={() => setProdView(null)} onDone={(id) => setProdView({ screen: 'task', id })} />;
  } else if (prodView?.screen === 'move') {
    body = <MoveScreen stage={prodView.stage} item={prodView.item} onBack={() => setProdView(null)} onDone={prodDone} />;
  } else if (prodView?.screen === 'task') {
    body = <TaskScreen id={prodView.id} onBack={() => { setProdView(null); refresh(); }} onDone={prodDone} />;
  } else if (prodView?.screen === 'close') {
    body = <CloseShift onBack={() => setProdView(null)} onDone={prodDone} />;
  } else if (stockForm?.type === 'inventory') {
    body = <InventoryForm docId={stockForm.docId} onBack={() => setStockForm(null)} onDone={stockDone} />;
  } else if (stockForm) {
    body = <StockForm type={stockForm.type} onBack={() => setStockForm(null)} onDone={stockDone} />;
  } else if (payFor) {
    body = <PaymentForm supplier={payFor} onBack={() => setPayFor(null)}
      onDone={(m) => { setPayFor(null); setToast(m); setTimeout(() => setToast(''), 3000); refresh(); }} />;
  } else if (cardId) {
    body = <SupplierCard id={cardId} onBack={() => setCardId(null)} onPay={setPayFor} />;
  } else if (shiftId) {
    body = <ShiftDetail id={shiftId} onBack={() => setShiftId(null)} onChanged={refresh} onCard={setCardId} />;
  } else if (current === 'collect') body = <Collector tick={tick} refresh={refresh} setFull={setFull} histReq={histReq} />;
  else if (current === 'agent') body = <AgentShops tick={tick} onOrder={setVisitShop} onWriteoff={() => setAgentWo(true)} onChanged={(m) => { say(m); refresh(); }} />;
  else if (current === 'loading') body = <LoadingDay tick={tick} onAgent={setLoadAgent} />;
  else if (current === 'pos') body = <Pos preset={posPreset} onPresetUsed={() => setPosPreset(null)} onDone={(m) => { say(m); refresh(); }} />;
  else if (current === 'customers') body = <Customers tick={tick} />;
  else if (current === 'posHist') body = <PosHistory tick={tick} onDone={(m) => { say(m); refresh(); }} onReturn={(p) => { setPosPreset(p); setTab('pos'); }} />;
  else if (current === 'reprocess') body = <Reprocess tick={tick} onDone={(m) => { say(m); refresh(); }} />;
  else if (current === 'cash') body = <Cash tick={tick} onDone={(m) => { say(m); refresh(); }} />;
  else if (current === 'oxliq') body = <Oxliq tick={tick} onDone={(m) => { say(m); refresh(); }} />;
  else if (current === 'today') body = <Today onShift={setShiftId} />;
  else if (current === 'shifts') body = <Shifts onShift={setShiftId} tick={tick} />;
  else if (current === 'prod') body = <Production tick={tick} onNew={(x) => setProdView({ screen: 'new', ...x })} onMove={(x) => setProdView({ screen: 'move', ...x })} onTask={(id) => setProdView({ screen: 'task', id })} onClose={() => setProdView({ screen: 'close' })} />;
  else if (current === 'stock') body = <Stock tick={tick} onForm={(type, docId) => setStockForm({ type, docId })} />;
  else if (current === 'debts') body = <Debts onOpen={setCardId} onPay={setPayFor} tick={tick} />;
  else if (current === 'pays') body = <Payments onOpen={setCardId} />;
  else if (current === 'mypays') body = <MyPayments />;
  else body = <Profile tick={tick} onLogout={onLogout} setFull={setFull} />;

  const detail = !!(agentWo || loadAgent || visitShop || orderShop || prodView || stockForm || payFor || cardId || shiftId);
  const chrome = !full && !detail;
  return (
    <View style={{ flex: 1 }}>
      {chrome && (
        <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12, paddingVertical: 8, gap: 10, borderBottomWidth: 1, borderColor: C.line }}>
          <Logo size={28} />
          <Text style={[s.text, { flex: 1, fontWeight: '700' }]} numberOfLines={1}>{api.getBrand().companyName || 'Yaya'}</Text>
          <OutboxBadge />
          <Text style={s.muted} numberOfLines={1}>{me?.name || me?.login} · {me?.role}</Text>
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
      {chrome && tabs.length > 1 && (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} bounces={false}
          style={{ flexGrow: 0, borderTopWidth: 1, borderColor: C.line, backgroundColor: C.card }}
          contentContainerStyle={{ flexGrow: 1 }}>
          {tabs.map(([k, t]) => (
            <Pressable key={k} onPress={() => setTab(k)}
              onLongPress={k === 'collect' && api.can('collect.view_own_shifts') ? () => { setTab('collect'); setHistReq((n) => n + 1); } : undefined}
              delayLongPress={2000}
              style={{ flexGrow: 1, minWidth: 68, paddingVertical: 13, paddingHorizontal: 10, alignItems: 'center', justifyContent: 'center' }}>
              <View>
                <Text numberOfLines={1} style={{ fontSize: 13.5, fontWeight: current === k ? '700' : '500', color: current === k ? C.accent : C.muted }}>{t}</Text>
              </View>
            </Pressable>
          ))}
        </ScrollView>
      )}
    </View>
  );
}
